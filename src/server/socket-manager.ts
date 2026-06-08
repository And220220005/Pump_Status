import { Server as SocketIOServer, Socket } from 'socket.io';
import { Server as HttpServer } from 'http';
import { publishCommand, isMqttConnected, getMqttBrokerUrl } from './mqtt-client';

let io: SocketIOServer | null = null;

export function initSocketServer(httpServer: HttpServer): SocketIOServer {
  io = new SocketIOServer(httpServer, {
    cors: {
      origin: '*', // Allow connections from inside AI Studio and multi-origins
      methods: ['GET', 'POST']
    }
  });

  console.log('[Socket.IO] Real-time manager initialized.');

  io.on('connection', (socket: Socket) => {
    console.log(`[Socket.IO] Client connected: ${socket.id}`);

    // Push the current MQTT connection state immediately on handshake
    socket.emit('mqtt_status', { 
      connected: isMqttConnected(), 
      broker: getMqttBrokerUrl() 
    });

    // Client registers interested IMEI
    socket.on('register_device', ({ imei }: { imei: string }) => {
      if (!imei || typeof imei !== 'string' || imei.trim().length === 0) {
        console.warn(`[Socket.IO] Invalid IMEI registration from client ${socket.id}`);
        return;
      }

      console.log(`[Socket.IO] Client ${socket.id} registered subscription for IMEI: ${imei}`);
      socket.join(imei);
    });

    // Client unregisters/leaves an IMEI room (optional helper)
    socket.on('unregister_device', ({ imei }: { imei: string }) => {
      if (imei) {
        console.log(`[Socket.IO] Client ${socket.id} unregistered subscription for IMEI: ${imei}`);
        socket.leave(imei);
      }
    });

    // Client requests command send to device
    socket.on('send_command', async ({ imei, command }: { imei: string; command: string }) => {
      console.log(`[Socket.IO] Command received from client ${socket.id}: IMEI=${imei}, Command=${command}`);
      
      // Basic validity
      if (!imei || !command) {
        socket.emit('command_ack', { imei, command, success: false, error: 'Missing IMEI or command' });
        return;
      }

      try {
        // Publish order to MQTT Client
        const published = publishCommand(imei, command);
        if (published) {
          console.log(`[Socket.IO] Command "${command}" successfully routed to MQTT broker for IMEI=${imei}`);
          // Emit a prompt acknowledgment of transport
          io?.to(imei).emit('command_ack', { imei, command, success: true });
        } else {
          console.error(`[Socket.IO] MQTT client failed to handle command routing for IMEI=${imei}`);
          socket.emit('command_ack', { imei, command, success: false, error: 'MQTT service unavailable' });
        }
      } catch (err: any) {
        console.error(`[Socket.IO] Command dispatch failed for IMEI=${imei}:`, err);
        socket.emit('command_ack', { imei, command, success: false, error: err.message || 'Internal dispatch error' });
      }
    });

    socket.on('disconnect', () => {
      console.log(`[Socket.IO] Client disconnected: ${socket.id}`);
    });
  });

  return io;
}

/**
 * Emit an event to all client sockets subscribed to the 'imei' room
 */
export function emitToDeviceRoom(imei: string, eventName: string, payload: any): void {
  if (!io) {
    console.warn(`[Socket.IO] Warning: Trying to emit event "${eventName}" before Server is initialized.`);
    return;
  }
  
  console.log(`[Socket.IO] Broadcasting event "${eventName}" to Room of IMEI=${imei}:`, JSON.stringify(payload));
  io.to(imei).emit(eventName, payload);
}

/**
 * Broadcast an event to all connected sockets
 */
export function broadcastEvent(eventName: string, payload: any): void {
  if (!io) {
    return;
  }
  io.emit(eventName, payload);
}
