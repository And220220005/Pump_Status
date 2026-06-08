import mqtt from 'mqtt';
import { run, db } from './database';
import { emitToDeviceRoom, broadcastEvent } from './socket-manager';

let client: mqtt.MqttClient | null = null;

const BROKER_URLS = [
  'mqtt://broker.emqx.io:1883',
  'ws://broker.emqx.io:8083/mqtt',
  'wss://broker.emqx.io:8084/mqtt',
  'ws://broker.emqx.io:80/mqtt'
];

let currentBrokerIndex = 0;
let connectionAttemptsLocal = 0;

export function isMqttConnected(): boolean {
  return client !== null && client.connected;
}

export function getMqttBrokerUrl(): string {
  return BROKER_URLS[currentBrokerIndex];
}

function switchBroker() {
  if (!client) return;
  
  const prevBrokerUrl = BROKER_URLS[currentBrokerIndex];
  console.log(`[MQTT] Initiating active protocol fallback from: ${prevBrokerUrl}`);
  client.end(true); 
  
  currentBrokerIndex = (currentBrokerIndex + 1) % BROKER_URLS.length;
  const nextBroker = BROKER_URLS[currentBrokerIndex];
  console.log(`[MQTT] Moving to fallback broker URL: ${nextBroker}`);
  
  initMqttClient();
}

// Helper to normalize any incoming state variation representation to strictly 'ON' | 'OFF'
function normalizePumpState(stateVal: any, ackVal?: any): 'ON' | 'OFF' {
  const cleanAck = String(ackVal || '').trim().toUpperCase();
  const cleanState = String(stateVal || '').trim().toUpperCase();

  // If the acknowledgment says "PUMP IS ON", turn on
  if (cleanAck.includes('PUMP IS ON')) {
    return 'ON';
  }
  // If the acknowledgment says "PUMP IS OFF", turn off
  if (cleanAck.includes('PUMP IS OFF')) {
    return 'OFF';
  }

  const merged = cleanState || cleanAck;
  if (
    merged === 'ON' ||
    merged === 'YES' ||
    merged === '1' ||
    merged === 'TRUE' ||
    merged === 'HIGH' ||
    merged.includes('MOTOR ON') ||
    merged.includes('ACTIVE')
  ) {
    return 'ON';
  }
  return 'OFF';
}

export function initMqttClient(): mqtt.MqttClient {
  const BROKER_URL = BROKER_URLS[currentBrokerIndex];
  console.log('[MQTT] Connecting to Broker URL:', BROKER_URL);

  client = mqtt.connect(BROKER_URL, {
    keepalive: 60,
    reconnectPeriod: 2000, // Reconnect every 2 seconds on connection lapse
    clientId: `iot_pump_server_${Math.random().toString(16).substring(2, 10)}`,
    clean: true
  });

  client.on('connect', () => {
    console.log(`[MQTT] Successfully connected to EMQX client broker: ${BROKER_URL}`);
    connectionAttemptsLocal = 0;
    
    // Broadcast status to socket clients
    broadcastEvent('mqtt_status', { connected: true, broker: BROKER_URL });
    
    // Subscribe to the telemetry and acknowledgment topics
    client?.subscribe('esp32/+/data', (err) => {
      if (err) console.error('[MQTT] Subscription error for esp32/+/data:', err);
      else console.log('[MQTT] Subscribed to esp32/+/data');
    });

    client?.subscribe('esp32/+/data/ack', (err) => {
      if (err) console.error('[MQTT] Subscription error for esp32/+/data/ack:', err);
      else console.log('[MQTT] Subscribed to esp32/+/data/ack');
    });
  });

  client.on('error', (error) => {
    console.error(`[MQTT] Connection or Protocol Error on ${BROKER_URL}:`, error);
    broadcastEvent('mqtt_status', { connected: false, broker: BROKER_URL, error: error.message });

    connectionAttemptsLocal++;
    if (connectionAttemptsLocal >= 3) {
      connectionAttemptsLocal = 0;
      switchBroker();
    }
  });

  client.on('offline', () => {
    console.warn(`[MQTT] Client went offline on ${BROKER_URL}. Reconnection pending...`);
    broadcastEvent('mqtt_status', { connected: false, broker: BROKER_URL });

    connectionAttemptsLocal++;
    if (connectionAttemptsLocal >= 4) {
      connectionAttemptsLocal = 0;
      switchBroker();
    }
  });

  client.on('reconnect', () => {
    console.log(`[MQTT] Attempting to reconnect to MQTT Broker on ${BROKER_URL}...`);
    broadcastEvent('mqtt_status', { connected: false, broker: BROKER_URL, reconnecting: true });
  });

  client.on('message', async (topic, message) => {
    const rawPayload = message.toString();
    console.log(`[MQTT] Received message on topic: "${topic}" -> \n  Payload: ${rawPayload}`);

    try {
      const topicParts = topic.split('/');
      // Expected structure: esp32/[IMEI]/data OR esp32/[IMEI]/data/ack
      if (topicParts[0] !== 'esp32' || topicParts.length < 3) {
        console.warn(`[MQTT] Discarded message on unrecognized topic structure: "${topic}"`);
        return;
      }

      const imei = topicParts[1];
      const isAck = topicParts.length === 4 && topicParts[3] === 'ack';

      // 15-digit validation check for safety (numbers only)
      if (!/^\d{15}$/.test(imei)) {
        console.warn(`[MQTT] Received message from invalid IMEI format: "${imei}". Ignoring.`);
        return;
      }

      // Read custom JSON or simple text
      let parsedPayload: any = {};
      try {
        parsedPayload = JSON.parse(rawPayload);
      } catch (e) {
        // Fallback for simple string data (e.g. "ON" or "OFF")
        console.log(`[MQTT] Raw message is not JSON. Interpreting string value as state.`);
        parsedPayload = { pumpState: rawPayload.trim() };
      }

      if (isAck) {
        // Handle acknowledgment sequence from esp32/[IMEI]/data/ack
        const acknowledgment = parsedPayload.acknowledgment || parsedPayload.status || '';
        const rawState = parsedPayload.pumpState || parsedPayload.current_state || parsedPayload.state || '';
        
        // Normalize using both payload state and/or acknowledgment string for perfect compatibility
        const pumpState = normalizePumpState(rawState, acknowledgment);

        console.log(`[MQTT] Acknowledgment processed for IMEI: ${imei}. Status: ${acknowledgment}, mapped state: ${pumpState}`);
        
        // Update DB current state
        await run(`
          UPDATE devices 
          SET current_state = ?, last_seen = datetime('now'), is_online = 1 
          WHERE imei = ?
        `, [pumpState, imei]);

        // Forward to Socket.IO room
        emitToDeviceRoom(imei, 'device_ack', {
          imei,
          acknowledgment,
          pumpState
        });

      } else {
        // Handle telemetry data from esp32/[IMEI]/data
        const rawState = parsedPayload.pumpState || parsedPayload.current_state || parsedPayload.state || '';
        const pumpState = normalizePumpState(rawState);
        
        const signalQuality = typeof parsedPayload.signal === 'number' 
          ? parsedPayload.signal 
          : (typeof parsedPayload.signal_quality === 'number' ? parsedPayload.signal_quality : 15);
        
        // Extract optional telemetric details from payload
        const motorOn = parsedPayload.motorOn || parsedPayload.motor_on || 'NO';
        const schedTimer = parsedPayload.schedTimer || parsedPayload.sched_timer || 'OFF';
        const dryRun = parsedPayload.dryRun || parsedPayload.dry_run || 'OFF';
        const stopTimer = parsedPayload.stopTimer || parsedPayload.stop_timer || 'OFF';
        const overload = parsedPayload.overload || 'NORMAL';
        const autoOn = parsedPayload.autoOn || parsedPayload.auto_on || 'MANUAL';
        const lineFault = parsedPayload.lineFault || parsedPayload.line_fault || 'NORMAL';
        const manualOn = parsedPayload.manualOn || parsedPayload.manual_on || 'YES';
        const currentAmps = typeof parsedPayload.current === 'number' 
          ? parsedPayload.current 
          : (typeof parsedPayload.current_amps === 'number' ? parsedPayload.current_amps : 0.0);

        console.log(`[MQTT] Processing telemetry update for IMEI: ${imei}. Pump: ${pumpState}, Signal: ${signalQuality}`);

        // Persist/Upsert back to local SQLite DB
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
        ]);

        // Forward to Socket.IO room for real-time app rendering
        emitToDeviceRoom(imei, 'device_data', {
          imei,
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
    } catch (e) {
      console.error('[MQTT] Handler error when resolving message:', e);
    }
  });

  return client;
}

/**
 * Publish command to the MQTT broker topic `esp32/[IMEI]/command`
 */
export function publishCommand(imei: string, command: string): boolean {
  if (!client) {
    console.error('[MQTT] Cannot publish command: MQTT Client is uninitialized.');
    return false;
  }

  // The ESP32 is subscribed to `esp32/[IMEI]/led` according to its source script
  const primaryTopic = `esp32/${imei}/led`;
  const fallbackTopic = `esp32/${imei}/command`;
  
  console.log(`[MQTT] Dispatching command "${command}" for IMEI: ${imei}. Local state: ${client.connected ? 'Connected' : 'Disconnected (will queue)'}`);

  // Publish to primary topic
  client.publish(primaryTopic, command, { qos: 1 }, (err) => {
    if (err) {
      console.error(`[MQTT] Publication error on primary topic "${primaryTopic}":`, err);
    } else {
      console.log(`[MQTT] Published command "${command}" to primary topic "${primaryTopic}"`);
    }
  });

  // Dual publish as a fallback option
  client.publish(fallbackTopic, command, { qos: 1 });

  return true;
}
