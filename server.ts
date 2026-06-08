import express from 'express';
import path from 'path';
import { createServer } from 'http';
import { initializeDatabase } from './src/server/database';
import { initSocketServer, emitToDeviceRoom } from './src/server/socket-manager';
import { initMqttClient } from './src/server/mqtt-client';
import devicesRouter from './src/server/routes/devices';
import { createServer as createViteServer } from 'vite';
import { query, run } from './src/server/database';

async function startServer() {
  const app = express();
  const server = createServer(app);
  const PORT = 3000;

  console.log('[Server] Initializing service components...');

  // 1. Initialize SQLite Database Tables
  await initializeDatabase();

  // 2. Initialize Socket.IO Server integrated with HTTP server
  initSocketServer(server);

  // 3. Start MQTT subscription client (connects to EMQX broker)
  initMqttClient();

  // Express body parsing middlewares
  app.use(express.json());
  app.use(express.urlencoded({ extended: true }));

  // 4. RESTful API Routes
  app.use('/api/devices', devicesRouter);

  // 5. Periodic IoT Device Offline Detector (Checks every 10 seconds)
  // If no message was received on esp32/[imei]/data for 60 seconds, mark is_online = 0 and publish status_change
  setInterval(async () => {
    try {
      // Fetch devices categorized as online in SQLite but missing telemetry for > 60 seconds
      const offlineDevices = await query<{ imei: string; last_seen: string }>(`
        SELECT imei, last_seen FROM devices 
        WHERE is_online = 1 AND datetime(last_seen) < datetime('now', '-60 seconds')
      `);

      for (const dev of offlineDevices) {
        await run('UPDATE devices SET is_online = 0 WHERE imei = ?', [dev.imei]);
        console.log(`[Offline Detection] IoT Device classified as offline: IMEI=${dev.imei} (No data for 60s)`);
        
        // Notify any active clients immediately
        emitToDeviceRoom(dev.imei, 'device_status_change', {
          imei: dev.imei,
          is_online: false,
          last_seen: dev.last_seen
        });
      }
    } catch (e) {
      console.error('[Offline Detection] Sweep loop execution failure:', e);
    }
  }, 10000);

  // 6. Vite Integration framework
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
    console.log('[Server] Vite middleware mounted in active DEVELOPMENT mode.');
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
    console.log('[Server] Static assets delivered from compiled build folder /dist in PRODUCTION mode.');
  }

  // 7. Core server activation
  server.listen(PORT, '0.0.0.0', () => {
    console.log(`[Server] Full-Stack Server operates securely on: http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((error) => {
  console.error('[Server] Critical start-up collapse:', error);
});
