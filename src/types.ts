export interface IoTDevice {
  id: number;
  imei: string;
  device_name: string;
  is_remembered: boolean | number;
  last_seen: string | null;
  created_at: string;
  is_online: boolean | number;
  current_state: 'ON' | 'OFF';
  signal_quality: number;

  // Dedicated parameter states
  motor_on: 'YES' | 'NO';
  sched_timer: 'ON' | 'OFF';
  dry_run: 'ON' | 'OFF';
  stop_timer: 'ON' | 'OFF';
  overload: 'NORMAL' | 'FAULT';
  auto_on: 'MANUAL' | 'AUTO';
  line_fault: 'NORMAL' | 'FAULT';
  manual_on: 'YES' | 'NO';
  current_amps: number;
}

export interface TelemetryLog {
  id: string;
  timestamp: string;
  imei: string;
  type: 'incoming' | 'ack' | 'command_sent' | 'sys_event';
  source: 'MQTT' | 'SOCKET' | 'SYSTEM';
  topic?: string;
  summary: string;
  details: any;
}
