import { Router, Request, Response } from 'express';
import { get, query, run } from '../database';

const router = Router();

// Validate IMEI is exactly 15 digits and numbers only
function validateImei(imei: string): boolean {
  return /^\d{15}$/.test(imei);
}

/**
 * @route POST /api/devices/verify
 * @desc Check if IMEI exists and is valid 15-digits format
 */
router.post('/verify', async (req: Request, res: Response): Promise<void> => {
  const { imei } = req.body;

  if (!imei || typeof imei !== 'string') {
    res.status(400).json({ success: false, valid: false, error: 'IMEI must be a valid string.' });
    return;
  }

  const cleanImei = imei.replace(/\s+/g, ''); // strip any space user entered
  if (!validateImei(cleanImei)) {
    res.status(400).json({ success: false, valid: false, error: 'IMEI must be exactly 15 numeric digits.' });
    return;
  }

  try {
    const device = await get<any>('SELECT * FROM devices WHERE imei = ?', [cleanImei]);
    res.json({
      success: true,
      valid: true,
      exists: !!device,
      device: device || null
    });
  } catch (error: any) {
    console.error('[API] Error in /verify route:', error);
    res.status(500).json({ success: false, error: 'Internal database query failure.' });
  }
});

/**
 * @route POST /api/devices/add
 * @desc Save new device to database
 */
router.post('/add', async (req: Request, res: Response): Promise<void> => {
  const { imei, device_name, is_remembered } = req.body;

  if (!imei || typeof imei !== 'string') {
    res.status(400).json({ success: false, error: 'IMEI is required and must be a valid string.' });
    return;
  }

  const cleanImei = imei.replace(/\s+/g, '');
  if (!validateImei(cleanImei)) {
    res.status(400).json({ success: false, error: 'IMEI must be exactly 15 numeric digits.' });
    return;
  }

  const name = device_name && typeof device_name === 'string' && device_name.trim().length > 0 
    ? device_name.trim() 
    : 'Motor Pump';

  const remembered = is_remembered === true ? 1 : 0;

  try {
    // Check if device already exists
    const existing = await get<any>('SELECT * FROM devices WHERE imei = ?', [cleanImei]);
    
    if (existing) {
      // Update its custom name or preferred remembrance status
      await run(
        'UPDATE devices SET device_name = ?, is_remembered = ? WHERE imei = ?',
        [name, remembered, cleanImei]
      );
      console.log(`[API] Updated existing device properties: IMEI=${cleanImei}, Name=${name}`);
    } else {
      // Build a fresh record
      await run(`
        INSERT INTO devices (
          imei, device_name, is_remembered, last_seen, created_at, is_online, current_state, signal_quality
        ) VALUES (?, ?, ?, datetime('now'), datetime('now'), 0, 'OFF', 0)
      `, [cleanImei, name, remembered]);
      console.log(`[API] Added brand new device record: IMEI=${cleanImei}, Name=${name}`);
    }

    const updatedDevice = await get<any>('SELECT * FROM devices WHERE imei = ?', [cleanImei]);
    res.status(existing ? 200 : 210).json({
      success: true,
      message: existing ? 'Device metadata updated successfully.' : 'New device registered.',
      device: updatedDevice
    });
  } catch (error: any) {
    console.error('[API] Error adding/modifying device:', error);
    res.status(500).json({ success: false, error: 'Database transaction failed.' });
  }
});

/**
 * @route GET /api/devices
 * @desc Retrieve list of all devices
 */
router.get('/', async (req: Request, res: Response): Promise<void> => {
  try {
    const devices = await query<any>('SELECT * FROM devices ORDER BY created_at DESC');
    res.json({
      success: true,
      devices
    });
  } catch (error: any) {
    console.error('[API] Error listing devices:', error);
    res.status(500).json({ success: false, error: 'Failed to access devices list.' });
  }
});

/**
 * @route DELETE /api/devices/:imei
 * @desc Unregister/delete device by IMEI
 */
router.delete('/:imei', async (req: Request, res: Response): Promise<void> => {
  const { imei } = req.params;

  if (!imei) {
    res.status(400).json({ success: false, error: 'IMEI parameter is required.' });
    return;
  }

  const cleanImei = imei.replace(/\s+/g, '');
  if (!validateImei(cleanImei)) {
    res.status(400).json({ success: false, error: 'IMEI format invalid.' });
    return;
  }

  try {
    const result = await run('DELETE FROM devices WHERE imei = ?', [cleanImei]);
    if (result.changes === 0) {
      res.status(410).json({ success: false, error: 'Device not found.' });
      return;
    }

    console.log(`[API] Device with IMEI=${cleanImei} is deleted.`);
    res.json({
      success: true,
      message: 'Device deleted successfully.'
    });
  } catch (error: any) {
    console.error('[API] Device delete error:', error);
    res.status(500).json({ success: false, error: 'Internal failure deleting device from storage.' });
  }
});

/**
 * @route GET /api/devices/:imei/status
 * @desc Fetch pump state and signal indicators
 */
router.get('/:imei/status', async (req: Request, res: Response): Promise<void> => {
  const { imei } = req.params;

  if (!imei) {
    res.status(400).json({ success: false, error: 'IMEI criteria required.' });
    return;
  }

  const cleanImei = imei.replace(/\s+/g, '');
  if (!validateImei(cleanImei)) {
    res.status(400).json({ success: false, error: 'Invalid IMEI specifications.' });
    return;
  }

  try {
    const statusResult = await get<any>(
      'SELECT imei, current_state, is_online, last_seen, signal_quality FROM devices WHERE imei = ?',
      [cleanImei]
    );

    if (!statusResult) {
      res.status(404).json({ success: false, error: 'Device record not located.' });
      return;
    }

    res.json({
      success: true,
      status: {
        imei: statusResult.imei,
        pumpState: statusResult.current_state,
        is_online: statusResult.is_online === 1,
        last_seen: statusResult.last_seen,
        signal: statusResult.signal_quality
      }
    });
  } catch (error: any) {
    console.error('[API] Error fetching status info:', error);
    res.status(500).json({ success: false, error: 'Unable to retrieve state parameters.' });
  }
});

/**
 * @route POST /api/devices/mock-mqtt
 * @desc Simulates an incoming MQTT packet (for browser sandbox preview and test logs)
 */
router.post('/mock-mqtt', async (req: Request, res: Response): Promise<void> => {
  const { imei, isAck, payload } = req.body;

  if (!imei || typeof imei !== 'string') {
    res.status(400).json({ success: false, error: 'IMEI parameter is required.' });
    return;
  }

  const cleanImei = imei.replace(/\s+/g, '');
  if (!validateImei(cleanImei)) {
    res.status(400).json({ success: false, error: 'IMEI must be exactly 15 numeric digits.' });
    return;
  }

  try {
    const { emitToDeviceRoom } = await import('../socket-manager');

    if (isAck) {
      const acknowledgment = payload?.acknowledgment || 'success';
      const pumpState = payload?.pumpState || 'OFF';

      console.log(`[Mock-MQTT] Simulating device ACK. IMEI=${cleanImei}, State=${pumpState}`);

      await run(`
        UPDATE devices 
        SET current_state = ?, last_seen = datetime('now'), is_online = 1 
        WHERE imei = ?
      `, [pumpState, cleanImei]);

      emitToDeviceRoom(cleanImei, 'device_ack', {
        imei: cleanImei,
        acknowledgment,
        pumpState
      });
    } else {
      const pumpState = payload?.pumpState || 'OFF';
      const signalQuality = typeof payload?.signal === 'number' ? payload.signal : 15;
      const motorOn = payload?.motorOn || 'NO';
      const schedTimer = payload?.schedTimer || 'OFF';
      const dryRun = payload?.dryRun || 'OFF';
      const stopTimer = payload?.stopTimer || 'OFF';
      const overload = payload?.overload || 'NORMAL';
      const autoOn = payload?.autoOn || 'MANUAL';
      const lineFault = payload?.lineFault || 'NORMAL';
      const manualOn = payload?.manualOn || 'YES';
      const currentAmps = typeof payload?.current === 'number' ? payload.current : 0.0;

      console.log(`[Mock-MQTT] Simulating active telemetry. IMEI=${cleanImei}, Pump=${pumpState}, Current=${currentAmps}A`);

      const sql = `
        INSERT INTO devices (
          imei, last_seen, is_online, current_state, signal_quality,
          motor_on, sched_timer, dry_run, stop_timer, overload, auto_on, line_fault, manual_on, current_amps,
          created_at
        ) VALUES (?, datetime('now'), 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
        ON CONFLICT(imei) DO UPDATE SET
          last_seen = datetime('now'),
          is_online = 1,
          signal_quality = excluded.signal_quality,
          motor_on = excluded.motor_on,
          sched_timer = excluded.sched_timer,
          dry_run = excluded.dry_run,
          stop_timer = excluded.stop_timer,
          overload = excluded.overload,
          auto_on = excluded.auto_on,
          line_fault = excluded.line_fault,
          manual_on = excluded.manual_on,
          current_amps = excluded.current_amps;
      `;

      await run(sql, [
        cleanImei,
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
      ]);

      emitToDeviceRoom(cleanImei, 'device_data', {
        imei: cleanImei,
        pumpState,
        timestamp: new Date().toISOString(),
        signal: signalQuality,
        motorOn,
        schedTimer,
        dryRun,
        stopTimer,
        overload,
        autoOn,
        lineFault,
        manualOn,
        current: currentAmps
      });
    }

    res.json({ success: true, message: 'Mock telemetric signal routed to Socket.IO handlers.' });
  } catch (error: any) {
    console.error('[API] Mock injection error:', error);
    res.status(500).json({ success: false, error: 'Fault processing virtual report.' });
  }
});

export default router;
