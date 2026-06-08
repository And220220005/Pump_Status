import React, { useState, useEffect, useRef } from 'react';
import { io, Socket } from 'socket.io-client';
import { 
  Wifi, 
  Home, 
  RotateCw, 
  History, 
  Settings, 
  Info, 
  AlertTriangle, 
  Edit3, 
  Check, 
  Trash2, 
  Plus, 
  Activity, 
  Send,
  ArrowLeft,
  Sliders,
  CheckCircle2,
  AlertCircle
} from 'lucide-react';
import { IoTDevice, TelemetryLog } from './types';

export default function App() {
  // Tabs and general screen state
  const [currentTab, setCurrentTab] = useState<'home' | 'devices' | 'history' | 'settings'>('home');
  const [devices, setDevices] = useState<IoTDevice[]>([]);
  const [selectedDeviceImei, setSelectedDeviceImei] = useState<string | null>(null);
  const [isAddingDevice, setIsAddingDevice] = useState<boolean>(false);
  const [logs, setLogs] = useState<TelemetryLog[]>([]);
  const [mqttStatus, setMqttStatus] = useState<string>('Connecting...');
  const [systemAlert, setSystemAlert] = useState<{ type: 'success' | 'error' | 'info'; message: string } | null>(null);

  // Forms state
  const [imeiInput, setImeiInput] = useState<string>('');
  const [deviceNameInput, setDeviceNameInput] = useState<string>('Motor Pump');
  const [isRememberedInput, setIsRememberedInput] = useState<boolean>(true);
  const [editingDeviceImei, setEditingDeviceImei] = useState<string | null>(null);
  const [editNameValue, setEditNameValue] = useState<string>('');

  // Socket.IO reference
  const socketRef = useRef<Socket | null>(null);
  const selectedImeiRef = useRef<string | null>(null);

  // Custom simulator state for developers
  const [simState, setSimState] = useState({
    imei: '458923321098274',
    pumpState: 'OFF' as 'ON' | 'OFF',
    signal: 24,
    motorOn: 'NO' as 'YES' | 'NO',
    schedTimer: 'OFF' as 'ON' | 'OFF',
    dryRun: 'OFF' as 'ON' | 'OFF',
    stopTimer: 'OFF' as 'ON' | 'OFF',
    overload: 'NORMAL' as 'NORMAL' | 'FAULT',
    autoOn: 'MANUAL' as 'MANUAL' | 'AUTO',
    lineFault: 'NORMAL' as 'NORMAL' | 'FAULT',
    manualOn: 'YES' as 'YES' | 'NO',
    current: 12.5
  });

  // Fetch initial devices list from SQLite Express server
  const fetchDevices = async () => {
    try {
      const response = await fetch('/api/devices');
      if (response.ok) {
        const data = await response.json();
        if (data.success && data.devices) {
          // Normalize sqlite numbers back to booleans where fitting
          const parsedDevices = data.devices.map((d: any) => ({
            ...d,
            is_remembered: d.is_remembered === 1,
            is_online: d.is_online === 1
          }));
          setDevices(parsedDevices);
        }
      }
    } catch (e) {
      console.error('[Client] Failed to load devices list:', e);
    }
  };

  // Setup client Socket.IO listeners
  useEffect(() => {
    // Connect to backend (automatically binds to the active hosting environment port & protocol)
    const socket = io();
    socketRef.current = socket;

    socket.on('connect', () => {
      console.log('[Socket.IO-Client] Linked to backend socket stream:', socket.id);
      
      if (selectedImeiRef.current) {
        console.log(`[Socket.IO-Client] Auto-registering room on connection for IMEI: ${selectedImeiRef.current}`);
        socket.emit('register_device', { imei: selectedImeiRef.current });
      }

      addLog({
        id: `sys-${Date.now()}`,
        timestamp: new Date().toISOString(),
        imei: 'SYSTEM',
        type: 'sys_event',
        source: 'SYSTEM',
        summary: 'Server linkage obtained.',
        details: { socketId: socket.id }
      });
    });

    socket.on('mqtt_status', (payload: any) => {
      console.log('[Socket.IO-Client] mqtt_status received:', payload);
      const { connected, broker } = payload;
      if (connected) {
        const cleanBroker = broker.replace('mqtt://', '').replace('ws://', '').replace('wss://', '');
        setMqttStatus(`Connected to ${cleanBroker}`);
      } else {
        setMqttStatus('Disconnected / Retrying...');
      }
    });

    socket.on('disconnect', () => {
      console.warn('[Socket.IO-Client] Link severed.');
      setMqttStatus('Disconnected');
    });

    // Handle standard telemetric updates
    socket.on('device_data', (payload: any) => {
      console.log('[Socket.IO-Client] device_data payload received:', payload);
      
      const { imei, timestamp, pumpState, signal, ...rest } = payload;
      
      // Update overall devices list
      setDevices(prev => 
        prev.map(d => d.imei === imei ? { 
          ...d, 
          is_online: true, 
          signal_quality: signal,
          last_seen: timestamp || new Date().toISOString(),
          motor_on: rest.motorOn || 'NO',
          sched_timer: rest.schedTimer || 'OFF',
          dry_run: rest.dryRun || 'OFF',
          stop_timer: rest.stopTimer || 'OFF',
          overload: rest.overload || 'NORMAL',
          auto_on: rest.autoOn || 'MANUAL',
          line_fault: rest.lineFault || 'NORMAL',
          manual_on: rest.manualOn || 'YES',
          current_amps: rest.current || 0.0
        } : d)
      );

      // Append to the list of log events
      addLog({
        id: `mqtt-data-${Date.now()}-${Math.random()}`,
        timestamp: timestamp || new Date().toISOString(),
        imei,
        type: 'incoming',
        source: 'MQTT',
        topic: `esp32/${imei}/data`,
        summary: `Telemetry update from pump. State: ${pumpState}, Load: ${rest.current || 0}A`,
        details: payload
      });
    });

    // Handle acknowledgments
    socket.on('device_ack', (payload: any) => {
      console.log('[Socket.IO-Client] device_ack payload received:', payload);
      const { imei, acknowledgment, pumpState } = payload;

      setDevices(prev => 
        prev.map(d => d.imei === imei ? { ...d, current_state: pumpState, is_online: true, last_seen: new Date().toISOString() } : d)
      );

      triggerNotification('success', `ACK Received from device (${imei}): Command ${acknowledgment.toUpperCase()}`);

      addLog({
        id: `mqtt-ack-${Date.now()}-${Math.random()}`,
        timestamp: new Date().toISOString(),
        imei,
        type: 'ack',
        source: 'MQTT',
        topic: `esp32/${imei}/data/ack`,
        summary: `State modification acknowledged: ${pumpState} (${acknowledgment})`,
        details: payload
      });
    });

    // Handle online statuses
    socket.on('device_status_change', (payload: any) => {
      console.log('[Socket.IO-Client] device_status_change:', payload);
      const { imei, is_online, last_seen } = payload;

      setDevices(prev => 
        prev.map(d => d.imei === imei ? { ...d, is_online: !!is_online, last_seen } : d)
      );

      triggerNotification(
        is_online ? 'success' : 'error', 
        `Device ${imei} is now ${is_online ? 'ONLINE' : 'OFFLINE'}`
      );

      addLog({
        id: `mqtt-status-${Date.now()}`,
        timestamp: new Date().toISOString(),
        imei,
        type: 'sys_event',
        source: 'SYSTEM',
        summary: `Status adjustment: Device marked ${is_online ? 'ONLINE' : 'OFFLINE'}.`,
        details: payload
      });
    });

    // Handle socket acknowledgment
    socket.on('command_ack', (payload: any) => {
      console.log('[Socket.IO-Client] command_ack:', payload);
      const { imei, command, success, error } = payload;

      if (success) {
        triggerNotification('info', `Command "${command}" dispatched over MQTT.`);
      } else {
        triggerNotification('error', `Command dispatch failed: ${error || 'Unknown issue'}`);
      }

      addLog({
        id: `cmd-ack-${Date.now()}`,
        timestamp: new Date().toISOString(),
        imei,
        type: 'command_sent',
        source: 'SOCKET',
        summary: `Command dispatch requested: ${command} (${success ? 'Sent' : 'Failed'})`,
        details: payload
      });
    });

    // Fetch initial list
    fetchDevices();

    return () => {
      socket.disconnect();
    };
  }, []);

  // Sync WebSocket room when toggling across specific devices
  useEffect(() => {
    selectedImeiRef.current = selectedDeviceImei;
    if (selectedDeviceImei && socketRef.current) {
      console.log(`[Socket.IO-Client] Subscribing room for highlighted IMEI: ${selectedDeviceImei}`);
      socketRef.current.emit('register_device', { imei: selectedDeviceImei });
    }
  }, [selectedDeviceImei]);

  // Helper method to update local React notification alerts
  const triggerNotification = (type: 'success' | 'error' | 'info', message: string) => {
    setSystemAlert({ type, message });
    setTimeout(() => {
      setSystemAlert(null);
    }, 4500);
  };

  // Helper to prepend list logs
  const addLog = (log: TelemetryLog) => {
    setLogs(prev => [log, ...prev].slice(0, 150)); // cap at 150 indices
  };

  // Custom formatter for spacing numbers: "45892 33210 98274"
  const formatImeiString = (val: string) => {
    const digits = val.replace(/\D/g, '').slice(0, 15);
    const chunks = [];
    for (let i = 0; i < digits.length; i += 5) {
      chunks.push(digits.substring(i, i + 5));
    }
    return chunks.join(' ');
  };

  // Form handle for IMEI numeric filter
  const handleImeiChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const formatted = formatImeiString(e.target.value);
    setImeiInput(formatted);
  };

  // API Call: Register Device
  const handleRegisterDevice = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanImei = imeiInput.replace(/\s+/g, '');
    
    if (cleanImei.length !== 15 || !/^\d{15}$/.test(cleanImei)) {
      triggerNotification('error', 'IMEI must be exactly 15 numeric digits (numbers-only).');
      return;
    }

    try {
      // Step A: verify
      const verifyRes = await fetch('/api/devices/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ imei: cleanImei })
      });

      if (!verifyRes.ok) {
        const errorData = await verifyRes.json();
        triggerNotification('error', errorData.error || 'Validation failure on server.');
        return;
      }

      // Step B: register/add to Database
      const addRes = await fetch('/api/devices/add', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          imei: cleanImei,
          device_name: deviceNameInput,
          is_remembered: isRememberedInput
        })
      });

      if (addRes.ok) {
        const result = await addRes.json();
        triggerNotification('success', `Device registered successfully! Name: ${result.device.device_name}`);
        
        // Reset and direct straight to status inspect view
        setImeiInput('');
        setDeviceNameInput('Motor Pump');
        setIsRememberedInput(true);
        setIsAddingDevice(false);
        
        // Refresh grid
        await fetchDevices();
        
        // Open control panel
        setSelectedDeviceImei(cleanImei);
        setCurrentTab('home');
      } else {
        const errorData = await addRes.json();
        triggerNotification('error', errorData.error || 'Registration failed.');
      }
    } catch (err: any) {
      triggerNotification('error', `Connection error: ${err.message}`);
    }
  };

  // API Call: Command Send (ON, OFF, TOGGLE, STATUS)
  const dispatchCommand = (command: 'ON' | 'OFF' | 'TOGGLE' | 'STATUS') => {
    if (!selectedDeviceImei) {
      triggerNotification('error', 'Select a device before commanding.');
      return;
    }
    
    if (!socketRef.current) {
      triggerNotification('error', 'Socket server connection currently missing.');
      return;
    }

    console.log(`[Client] Dispatching Command "${command}" to client sockets room for: ${selectedDeviceImei}`);
    socketRef.current.emit('send_command', {
      imei: selectedDeviceImei,
      command
    });
  };

  // API Call: Delete Device
  const handleDeleteDevice = async (imei: string) => {
    if (!window.confirm(`Are you sure you want to unregister and remove device with IMEI: ${imei}?`)) {
      return;
    }

    try {
      const response = await fetch(`/api/devices/${imei}`, {
        method: 'DELETE'
      });

      if (response.ok) {
        triggerNotification('success', 'Device unregistered from SQLite storage.');
        if (selectedDeviceImei === imei) {
          setSelectedDeviceImei(null);
        }
        await fetchDevices();
      } else {
        triggerNotification('error', 'Failed to delete device.');
      }
    } catch (e) {
      triggerNotification('error', 'A network failure restricted deletion.');
    }
  };

  // API Call: Rename Device inline
  const handleRenameDevice = async (imei: string, newName: string) => {
    if (!newName.trim()) return;

    try {
      const response = await fetch('/api/devices/add', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          imei,
          device_name: newName,
          is_remembered: true
        })
      });

      if (response.ok) {
        triggerNotification('success', 'Device name updated.');
        setEditingDeviceImei(null);
        await fetchDevices();
      } else {
        triggerNotification('error', 'Failed to rename device.');
      }
    } catch (e) {
      triggerNotification('error', 'Networking error while updating device name.');
    }
  };

  // Virtual simulator triggers (sends fake report from client side on Settings tab)
  const triggerMockReport = async (isAck: boolean) => {
    const rawImei = simState.imei.replace(/\s+/g, '');
    if (rawImei.length !== 15) {
      triggerNotification('error', 'Simulator IMEI must be exactly 15 digits.');
      return;
    }

    const payload = isAck 
      ? { acknowledgment: 'SUCCESS', pumpState: simState.pumpState }
      : {
          pumpState: simState.pumpState,
          signal: simState.signal,
          motorOn: simState.motorOn,
          schedTimer: simState.schedTimer,
          dryRun: simState.dryRun,
          stopTimer: simState.stopTimer,
          overload: simState.overload,
          autoOn: simState.autoOn,
          lineFault: simState.lineFault,
          manualOn: simState.manualOn,
          current: simState.current
        };

    try {
      const res = await fetch('/api/devices/mock-mqtt', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          imei: rawImei,
          isAck,
          payload
        })
      });

      if (res.ok) {
        triggerNotification('success', `Mock telemetry packet injected for IMEI: ${rawImei}`);
        fetchDevices();
      } else {
        triggerNotification('error', 'Failed to transmit mock telemetry packet.');
      }
    } catch (err) {
      triggerNotification('error', 'Connection failure on simulator pipeline.');
    }
  };

  // Find active selected device details
  const activeDevice = devices.find(d => d.imei === selectedDeviceImei);

  return (
    <div className="min-h-screen bg-neutral-950 font-sans text-neutral-100 flex flex-col items-center justify-start p-0 sm:p-4 md:p-6 lg:p-8">
      
      {/* Phone container mockup - holds responsive constraint and looks incredibly modular like physical apps */}
      <div className="w-full max-w-md bg-[#fdf8f8] text-[#1c1b1b] min-h-[850px] shadow-2xl overflow-hidden rounded-none sm:rounded-3xl border border-neutral-200/50 flex flex-col justify-between relative">
        
        {/* Floating System Alert Dialog */}
        {systemAlert && (
          <div className="absolute top-16 left-4 right-4 z-50 animate-bounce">
            <div className={`p-3.5 rounded-lg shadow-xl text-xs flex items-center gap-2.5 font-medium border ${
              systemAlert.type === 'success' 
                ? 'bg-emerald-50 border-emerald-100 text-emerald-800' 
                : systemAlert.type === 'error'
                  ? 'bg-red-50 border-red-100 text-red-800'
                  : 'bg-blue-50 border-blue-100 text-blue-800'
            }`}>
              {systemAlert.type === 'success' && <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />}
              {systemAlert.type === 'error' && <AlertCircle className="w-4 h-4 shrink-0 text-red-600" />}
              {systemAlert.type === 'info' && <Wifi className="w-4 h-4 shrink-0 text-blue-600" />}
              <div>{systemAlert.message}</div>
            </div>
          </div>
        )}

        {/* 1. STATUS HEADER SECTION (Unified design for high stakes) */}
        <header className="px-5 pt-4 pb-3 bg-white border-b border-[#f1edec] flex items-center justify-between sticky top-0 z-40">
          <div className="flex items-center gap-1.5 text-[#1c1b1b]">
            <div className="relative flex items-center justify-center p-1.5 rounded-lg bg-[#f1edec]">
              <Wifi className={`w-4 h-4 ${activeDevice && activeDevice.is_online ? 'text-emerald-600 animate-pulse' : 'text-[#747878]'}`} />
              {activeDevice && activeDevice.is_online && (
                <span className="absolute top-0 right-0 w-2 h-2 rounded-full bg-emerald-500 pulse-indicator" />
              )}
            </div>
            
            <span className="font-sans font-bold tracking-tight text-sm uppercase">
              {currentTab === 'home' && selectedDeviceImei ? 'Pump Telemetry' : `${currentTab} Panel`}
            </span>
          </div>

          <h1 className="text-xs font-mono font-semibold text-[#747878] bg-[#f1edec] px-2.5 py-1 rounded">
            {selectedDeviceImei ? `IMEI: ${selectedDeviceImei.substring(0, 5)}...` : 'MQTT HUB'}
          </h1>

          <div className="flex items-center gap-1.5">
            {/* Phone style signal lines */}
            <span className="w-1.5 h-2 bg-emerald-500 rounded-sm"></span>
            <span className="w-1.5 h-3 bg-emerald-500 rounded-sm"></span>
            <span className="w-1.5 h-4 bg-emerald-500 rounded-sm"></span>
          </div>
        </header>

        {/* 2. CORE VIEW SWITCH AREA (With high negative space layouts) */}
        <main className="flex-1 overflow-y-auto bg-[#fdf8f8] p-4 flex flex-col">

          {/* HOME TAB */}
          {currentTab === 'home' && (
            <>
              {selectedDeviceImei && activeDevice ? (
                /* PUMP STATUS CONTROL VIEW */
                <section className="flex flex-col gap-4 animate-fadeIn">
                  
                  {/* Back button */}
                  <button 
                    onClick={() => setSelectedDeviceImei(null)}
                    className="self-start flex items-center gap-1.5 text-xs font-mono text-[#005baf] hover:underline font-semibold bg-white px-2.5 py-1.5 rounded-md shadow-xs border border-neutral-100"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" /> Back to Devices
                  </button>

                  {/* Motor Pump Info Card */}
                  <div className="bg-white p-4 rounded-xl border border-[#f1edec] flex items-center justify-between shadow-xs relative overflow-hidden">
                    <div className="absolute top-0 left-0 bottom-0 w-1.5 bg-[#005baf]"></div>
                    <div className="pl-2">
                      {editingDeviceImei === activeDevice.imei ? (
                        <div className="flex items-center gap-2">
                          <input 
                            type="text" 
                            className="bg-neutral-50 text-sm font-semibold p-1 border rounded text-[#1c1b1b]"
                            value={editNameValue}
                            onChange={(e) => setEditNameValue(e.target.value)}
                            autoFocus
                          />
                          <button 
                            onClick={() => handleRenameDevice(activeDevice.imei, editNameValue)}
                            className="p-1 text-emerald-600 hover:bg-emerald-50 rounded"
                          >
                            <Check className="w-4 h-4" />
                          </button>
                        </div>
                      ) : (
                        <div className="flex items-center gap-2">
                          <h2 className="font-sans font-bold text-lg text-[#1c1b1b]">{activeDevice.device_name}</h2>
                          <button 
                            onClick={() => {
                              setEditingDeviceImei(activeDevice.imei);
                              setEditNameValue(activeDevice.device_name);
                            }}
                            className="p-1 hover:bg-neutral-100 text-[#747878] rounded transition-colors"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      )}
                      <p className="text-xs font-mono text-[#747878] mt-0.5">
                        IMEI: {formatImeiString(activeDevice.imei)}
                      </p>
                    </div>

                    <div className="flex flex-col items-end">
                      <span className={`text-[10px] uppercase font-mono px-2 py-0.5 rounded ${
                        activeDevice.is_online ? 'bg-emerald-50 text-emerald-800 border border-emerald-100' : 'bg-red-50 text-[#ba1a1a] border border-red-100'
                      }`}>
                        {activeDevice.is_online ? 'Online' : 'Offline'}
                      </span>
                      <p className="text-[10px] font-mono text-[#747878] mt-1 text-right">
                        Refreshed: {activeDevice.last_seen ? new Date(activeDevice.last_seen).toLocaleTimeString() : 'Never'}
                      </p>
                    </div>
                  </div>

                  {/* HUGE PUMP DISPLAY (READ-ONLY TELEMETRY FEEDBACK) */}
                  <div className="flex flex-col items-center justify-center py-8">
                    <div
                      className={`w-48 h-48 rounded-full flex flex-col items-center justify-center transition-all duration-300 relative select-none border-4 ${
                        activeDevice.current_state === 'ON'
                          ? 'bg-emerald-600 text-white shadow-xl shadow-emerald-500/20 border-emerald-500/30 ring-8 ring-emerald-500/10'
                          : 'bg-neutral-800 text-neutral-300 shadow-xl shadow-black/10 border-neutral-700/30 ring-8 ring-neutral-700/5'
                      }`}
                    >
                      <span className="text-[10px] font-mono uppercase tracking-widest opacity-80 mb-1.5 font-bold">PUMP TELEMETRY</span>
                      <span className="text-4xl font-sans font-extrabold tracking-tight">
                        {activeDevice.current_state === 'ON' ? 'ON' : 'OFF'}
                      </span>
                      <span className="text-[9px] font-mono opacity-85 absolute bottom-4.5 px-3.5 py-0.5 rounded-full bg-black/20 font-semibold flex items-center gap-1">
                        {activeDevice.current_state === 'ON' ? (
                          <>
                            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse"></span>
                            GPIO34 ACTIVE
                          </>
                        ) : (
                          <>
                            <span className="w-1.5 h-1.5 rounded-full bg-neutral-400"></span>
                            GPIO34 RELEASED
                          </>
                        )}
                      </span>
                    </div>
                    <p className="text-[11px] font-mono text-[#747878] mt-3.5 text-center px-6 leading-normal">
                      Feedback indicator synced with physical pin <strong>GPIO34</strong> on the ESP32.
                    </p>
                  </div>

                  {/* PARAMETERS CONTROL GRID */}
                  <div className="grid grid-cols-2 gap-3">
                    
                    <div className="bg-white px-3.5 py-3 rounded-lg border border-[#f1edec] flex flex-col justify-between shadow-xs">
                      <span className="text-[10px] font-mono font-bold text-[#747878] uppercase tracking-wider">MOTOR ON</span>
                      <span className={`text-md font-sans font-bold mt-1.5 ${
                        activeDevice.motor_on === 'YES' ? 'text-emerald-600' : 'text-[#ba1a1a]'
                      }`}>{activeDevice.motor_on || 'NO'}</span>
                    </div>

                    <div className="bg-white px-3.5 py-3 rounded-lg border border-[#f1edec] flex flex-col justify-between shadow-xs">
                      <span className="text-[10px] font-mono font-bold text-[#747878] uppercase tracking-wider">SCHED. TIMER</span>
                      <span className={`text-md font-sans font-bold mt-1.5 ${
                        activeDevice.sched_timer === 'ON' ? 'text-blue-600' : 'text-[#747878]'
                      }`}>{activeDevice.sched_timer || 'OFF'}</span>
                    </div>

                    <div className="bg-white px-3.5 py-3 rounded-lg border border-[#f1edec] flex flex-col justify-between shadow-xs">
                      <span className="text-[10px] font-mono font-bold text-[#747878] uppercase tracking-wider">DRY RUN</span>
                      <span className={`text-md font-sans font-bold mt-1.5 ${
                        activeDevice.dry_run === 'FAULT' ? 'text-[#ba1a1a]' : 'text-emerald-600'
                      }`}>{activeDevice.dry_run || 'OFF'}</span>
                    </div>

                    <div className="bg-white px-3.5 py-3 rounded-lg border border-[#f1edec] flex flex-col justify-between shadow-xs">
                      <span className="text-[10px] font-mono font-bold text-[#747878] uppercase tracking-wider">STOP TIMER</span>
                      <span className={`text-md font-sans font-bold mt-1.5 ${
                        activeDevice.stop_timer === 'ON' ? 'text-blue-600' : 'text-[#747878]'
                      }`}>{activeDevice.stop_timer || 'OFF'}</span>
                    </div>

                    <div className="bg-white px-3.5 py-3 rounded-lg border border-[#f1edec] flex flex-col justify-between shadow-xs">
                      <span className="text-[10px] font-mono font-bold text-[#747878] uppercase tracking-wider">OVER LOAD</span>
                      <span className={`text-md font-sans font-bold mt-1.5 ${
                        activeDevice.overload === 'FAULT' ? 'text-[#ba1a1a] font-black' : 'text-emerald-600'
                      }`}>{activeDevice.overload || 'NORMAL'}</span>
                    </div>

                    <div className="bg-white px-3.5 py-3 rounded-lg border border-[#f1edec] flex flex-col justify-between shadow-xs">
                      <span className="text-[10px] font-mono font-bold text-[#747878] uppercase tracking-wider">AUTO ON</span>
                      <span className="text-md text-[#ba1a1a] font-sans font-bold mt-1.5 uppercase">
                        {activeDevice.auto_on || 'MANUAL'}
                      </span>
                    </div>

                    <div className="bg-white px-3.5 py-3 rounded-lg border border-[#f1edec] flex flex-col justify-between shadow-xs col-span-1">
                      <span className="text-[10px] font-mono font-bold text-[#747878] uppercase tracking-wider">LINE FAULT</span>
                      <span className={`text-md font-sans font-bold mt-1.5 ${
                        activeDevice.line_fault === 'FAULT' ? 'text-[#ba1a1a] font-extrabold animate-pulse' : 'text-emerald-600'
                      }`}>{activeDevice.line_fault || 'NORMAL'}</span>
                    </div>

                    <div className="bg-white px-3.5 py-3 rounded-lg border border-[#f1edec] flex flex-col justify-between shadow-xs col-span-1">
                      <span className="text-[10px] font-mono font-bold text-[#747878] uppercase tracking-wider">MANUAL ON</span>
                      <span className="text-md text-emerald-600 font-sans font-bold mt-1.5">
                        {activeDevice.manual_on || 'YES'}
                      </span>
                    </div>

                  </div>

                  {/* CURRENT SLIDER GAUGE (A) */}
                  <div className="bg-white p-4 rounded-xl border border-[#f1edec] shadow-xs flex flex-col gap-2">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-mono font-bold text-[#747878] uppercase tracking-wider">CURRENT</span>
                      <span className="text-md font-mono font-bold text-[#1c1b1b]">
                        <span className="text-2xl font-bold font-sans mr-1">{activeDevice.current_amps ?? 12.5}</span> (A)
                      </span>
                    </div>

                    {/* Gradient color bar indicator */}
                    <div className="w-full h-3.5 bg-neutral-100 rounded-full overflow-hidden relative border border-neutral-200">
                      {/* Scale visual representations */}
                      <div className="absolute inset-0 flex">
                        <div className="w-1/2 bg-emerald-500/10"></div>
                        <div className="w-1/3 bg-[#ba1a1a]/10"></div>
                        <div className="w-1/6 bg-amber-500/10"></div>
                      </div>

                      {/* Actual visual fill indicator */}
                      <div 
                        className={`h-full transition-all duration-500 ${
                          (activeDevice.current_amps ?? 12.5) > 23 
                            ? 'bg-amber-500' 
                            : (activeDevice.current_amps ?? 12.5) > 15
                              ? 'bg-orange-500' 
                              : 'bg-emerald-500'
                        }`}
                        style={{ width: `${Math.min(((activeDevice.current_amps ?? 12.5) / 30) * 100, 100)}%` }}
                      ></div>
                    </div>

                    <div className="flex justify-between text-[9px] font-mono text-[#747878] mt-0.5">
                      <span>0A</span>
                      <span>15A</span>
                      <span>30A</span>
                    </div>
                  </div>

                  {/* COMMAND DIRECT BUTTONS PANEL */}
                  <div className="bg-white p-3 rounded-xl border border-[#f1edec] shadow-xs flex items-center justify-around gap-2">
                    <button 
                      onClick={() => dispatchCommand('ON')}
                      className="flex-1 py-3 text-xs tracking-wider uppercase font-sans font-extrabold text-white rounded bg-emerald-600 hover:bg-emerald-700 shadow-sm active:scale-95 cursor-pointer transition text-center"
                    >
                      ON
                    </button>
                    <button 
                      onClick={() => dispatchCommand('OFF')}
                      className="flex-1 py-3 text-xs tracking-wider uppercase font-sans font-extrabold text-white rounded bg-[#ba1a1a] hover:bg-rose-700 shadow-sm active:scale-95 cursor-pointer transition text-center"
                    >
                      OFF
                    </button>
                    <button 
                      onClick={() => dispatchCommand('STATUS')}
                      className="flex-1 py-3 text-xs tracking-wider uppercase font-sans font-extrabold text-white rounded bg-[#005baf] hover:bg-[#004f99] shadow-sm active:scale-95 cursor-pointer transition text-center"
                    >
                      STATUS
                    </button>
                    <button 
                      onClick={() => dispatchCommand('TOGGLE')}
                      className="flex-1 py-3 text-xs tracking-wider uppercase font-sans font-extrabold text-white rounded bg-[#868382] hover:bg-[#5f5e5e] shadow-sm active:scale-95 cursor-pointer transition text-center"
                    >
                      TOGGLE
                    </button>
                  </div>

                  {/* FOOTER STATS INFO */}
                  <div className="mt-3 text-[11px] font-mono text-[#747878] flex flex-col gap-0.5 border-t border-[#f1edec] pt-2">
                    <div className="flex justify-between">
                      <span>Broker Linkage:</span>
                      <span className="text-emerald-700 font-bold">{mqttStatus}</span>
                    </div>
                    <div className="flex justify-between">
                      <span>RSSI Signal Quality:</span>
                      <span>{activeDevice.signal_quality || 0}% ({activeDevice.signal_quality ? Math.round((activeDevice.signal_quality / 31) * 100) : 0}%)</span>
                    </div>
                  </div>

                </section>
              ) : (
                /* CHOOSE DEVICE FEED */
                <section className="flex flex-col gap-4 animate-fadeIn">
                  
                  <div className="flex items-center justify-between">
                    <div>
                      <h2 className="text-lg font-sans font-bold text-[#1c1b1b]">My Pump Controllers</h2>
                      <p className="text-xs text-[#747878]">Manage connected wireless ESP32 motor pumps</p>
                    </div>
                    <button 
                      onClick={() => {
                        setIsAddingDevice(true);
                        setCurrentTab('devices');
                      }}
                      className="p-2 inline-flex items-center gap-1 bg-[#1c1b1b] text-white rounded-lg hover:bg-neutral-800 text-xs font-semibold cursor-pointer"
                    >
                      <Plus className="w-4 h-4" /> Add New
                    </button>
                  </div>

                  {/* Device List Grid */}
                  {devices.length === 0 ? (
                    <div className="bg-white rounded-xl p-8 border border-dashed border-neutral-300 flex flex-col items-center justify-center text-center mt-6">
                      <div className="p-3 bg-neutral-50 rounded-full mb-3 text-neutral-400">
                        <Activity className="w-8 h-8" />
                      </div>
                      <h3 className="font-sans font-bold text-sm text-[#1c1b1b]">No registered pumps found</h3>
                      <p className="text-xs text-[#747878] mt-1.5 max-w-[240px]">
                        Add your SIM800 module via 15-digit IMEI to initialize telemetry routing.
                      </p>
                      <button 
                        onClick={() => {
                          setIsAddingDevice(true);
                          setCurrentTab('devices');
                        }}
                        className="mt-4 px-4 py-2 bg-[#005baf] text-white text-xs font-bold rounded-lg cursor-pointer"
                      >
                        Register New Device
                      </button>
                    </div>
                  ) : (
                    <div className="flex flex-col gap-3 mt-2">
                      {devices.map(device => (
                        <div 
                          key={device.imei}
                          className="bg-white rounded-xl border border-neutral-200/50 hover:border-neutral-300 transition-all p-3.5 flex items-center justify-between shadow-xs relative"
                        >
                          <div 
                            onClick={() => setSelectedDeviceImei(device.imei)}
                            className="flex-1 cursor-pointer"
                          >
                            <div className="flex items-center gap-2">
                              <h3 className="font-sans font-bold text-sm text-neutral-900 hover:text-blue-700 transition">
                                {device.device_name}
                              </h3>
                              <span className={`w-2 h-2 rounded-full ${device.is_online ? 'bg-emerald-500 animate-pulse' : 'bg-[#ba1a1a]'}`} />
                            </div>
                            
                            <p className="text-[11px] font-mono text-neutral-500 mt-0.5">
                              IMEI: {formatImeiString(device.imei)}
                            </p>

                            <div className="flex items-center gap-3 mt-1.5">
                              <span className="text-[10px] font-mono bg-neutral-100 text-neutral-600 px-1.5 py-0.5 rounded">
                                Pump: {device.current_state || 'OFF'}
                              </span>
                              <span className="text-[10px] font-mono bg-neutral-100 text-neutral-600 px-1.5 py-0.5 rounded">
                                Signal: {device.signal_quality || 0}/31
                              </span>
                            </div>
                          </div>

                          <div className="flex items-center gap-1.5">
                            <button 
                              onClick={() => setSelectedDeviceImei(device.imei)}
                              className="px-2.5 py-1.5 bg-[#f1edec] text-neutral-800 hover:bg-neutral-200 text-xs font-semibold rounded cursor-pointer transition"
                            >
                              Inspect
                            </button>
                            <button 
                              onClick={() => handleDeleteDevice(device.imei)}
                              className="p-1.5 text-rose-600 hover:bg-rose-50 rounded cursor-pointer transition"
                              title="Delete Device"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Direct Link to Help */}
                  <div className="bg-blue-50/50 p-4 rounded-xl border border-blue-100 flex gap-3 text-xs text-blue-900 mt-6 mt-auto">
                    <Info className="w-5 h-5 text-[#005baf] shrink-0 mt-0.5" />
                    <div>
                      <h4 className="font-bold font-sans">Testing Note</h4>
                      <p className="mt-1 leading-relaxed text-[#747878]">
                        To test updates in real-time, navigate to the <strong>Settings</strong> tab and open the **VIRTUAL ESP32 SIMULATOR**! You can trigger report pulses directly.
                      </p>
                    </div>
                  </div>

                </section>
              )}
            </>
          )}

          {/* DEVICES TAB (Includes Register device Image 1 structure) */}
          {currentTab === 'devices' && (
            <section className="flex flex-col gap-4 animate-fadeIn">
              
              {!isAddingDevice ? (
                <>
                  <div className="flex items-center justify-between">
                    <div>
                      <h2 className="text-lg font-sans font-bold text-neutral-900">Device Registry</h2>
                      <p className="text-xs text-neutral-500">View and enroll new SIM800 module credentials</p>
                    </div>
                    <button 
                      onClick={() => setIsAddingDevice(true)}
                      className="px-3 py-1.5 bg-[#1c1b1b] text-white text-xs font-bold rounded-lg cursor-pointer"
                    >
                      + Add New
                    </button>
                  </div>

                  {/* Simple registry table/list for maintenance */}
                  <div className="flex flex-col gap-2.5 mt-2">
                    {devices.map(device => (
                      <div key={device.imei} className="bg-white p-3 rounded-xl border border-neutral-200/50 flex justify-between items-center shadow-xs">
                        <div>
                          <h4 className="font-sans font-bold text-sm text-neutral-900">{device.device_name}</h4>
                          <code className="text-[10px] text-neutral-500 block mt-0.5">{formatImeiString(device.imei)}</code>
                        </div>
                        <div className="flex items-center gap-2">
                          <button 
                            onClick={() => {
                              setSelectedDeviceImei(device.imei);
                              setCurrentTab('home');
                            }}
                            className="text-xs font-semibold bg-blue-50 text-[#005baf] hover:bg-blue-100 px-2.5 py-1.5 rounded transition cursor-pointer"
                          >
                            Inspect
                          </button>
                          <button 
                            onClick={() => handleDeleteDevice(device.imei)}
                            className="p-1.5 text-[#ba1a1a] hover:bg-red-50 rounded cursor-pointer transition"
                          >
                            <Trash2 className="w-4.5 h-4.5" />
                          </button>
                        </div>
                      </div>
                    ))}

                    {devices.length === 0 && (
                      <div className="text-center py-8 text-neutral-400">
                        No devices enrolled. Click "Add New" to get started.
                      </div>
                    )}
                  </div>
                </>
              ) : (
                /* SCREEN 1: ADD ESP32 DEVICE FORM (Visual Match of Screenshot 1) */
                <form onSubmit={handleRegisterDevice} className="flex flex-col gap-4">
                  
                  {/* Header/back inside form */}
                  <div className="flex items-center justify-between">
                    <button 
                      type="button" 
                      onClick={() => setIsAddingDevice(false)}
                      className="flex items-center gap-1.5 text-xs text-neutral-600 font-semibold"
                    >
                      <ArrowLeft className="w-4 h-4" /> Back to registry
                    </button>
                    <span className="text-xs bg-neutral-200 text-neutral-700 font-mono px-2 py-0.5 rounded">
                      Form 01-A
                    </span>
                  </div>

                  {/* SETUP INSTRUCTIONS CARD (Screenshot matching) */}
                  <div className="bg-white border-l-4 border-[#005baf] p-4 rounded-r-lg border-y border-r border-[#f1edec] shadow-sm flex flex-col gap-2.5">
                    <div className="flex items-center gap-2.5 text-[#005baf] mb-1">
                      <Info className="w-5 h-5 shrink-0" />
                      <h3 className="font-sans font-extrabold text-sm text-[#1c1b1b]">Setup Instructions</h3>
                    </div>
                    
                    <ol className="flex flex-col gap-2 text-xs leading-relaxed text-[#444748]">
                      <li className="flex gap-2.5">
                        <span className="font-mono text-[#005baf] font-bold">01.</span>
                        <span>Enter the IMEI number of your SIM800 module.</span>
                      </li>
                      <li className="flex gap-2.5">
                        <span className="font-mono text-[#005baf] font-bold">02.</span>
                        <span>You can get IMEI through your code or top of your SIM800 module it will be printed.</span>
                      </li>
                      <li className="flex gap-2.5">
                        <span className="font-mono text-[#005baf] font-bold">03.</span>
                        <span>The IMEI must be 15 digits long for MQTT registration.</span>
                      </li>
                    </ol>
                  </div>

                  {/* DETAILED PURE CSS SCHEMATIC OF SIM800L MODULE (Breathtaking design detail) */}
                  <div className="w-full h-44 bg-[#ebe7e6] border border-[#c4c7c7] rounded-xl flex items-center justify-center p-4 shadow-inner">
                    {/* The SIM800L Board Representation in SVG/CSS */}
                    <div className="w-44 h-32 bg-[#bf1e2d] rounded-lg border-2 border-amber-500 p-2 relative shadow-md flex flex-col justify-between">
                      {/* Gold pins layout */}
                      <div className="absolute left-0.5 top-2 bottom-2 flex flex-col justify-between">
                        {[...Array(6)].map((_, i) => (
                          <div key={i} className="w-1.5 h-1.5 bg-amber-400 rounded-full border border-neutral-700"></div>
                        ))}
                      </div>
                      <div className="absolute right-0.5 top-2 bottom-2 flex flex-col justify-between">
                        {[...Array(6)].map((_, i) => (
                          <div key={i} className="w-1.5 h-1.5 bg-amber-400 rounded-full border border-neutral-700"></div>
                        ))}
                      </div>

                      {/* Header indicators */}
                      <div className="flex justify-between items-center px-2">
                        <span className="text-[7px] font-mono text-white/80">SIM800L</span>
                        <div className="flex gap-1">
                          {/* Pulsing led */}
                          <div className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse border border-neutral-900"></div>
                          {/* Antenna connector */}
                          <div className="w-3 h-3 bg-amber-400 rounded border border-neutral-900"></div>
                        </div>
                      </div>

                      {/* Metallic GSM Chip Core Cover */}
                      <div className="mx-2 bg-neutral-200 border-2 border-neutral-300 rounded p-1.5 flex-1 flex flex-col justify-between relative shadow-xs">
                        <div className="flex justify-between items-start">
                          <code className="text-[8px] font-bold font-mono text-neutral-800 tracking-tight leading-none">SIMCom</code>
                          <span className="text-[6px] font-sans font-bold bg-[#bf1e2d] text-white px-1 rounded-xs">SIM800L</span>
                        </div>

                        {/* Faux printable parameters with actual serial look */}
                        <div className="text-[6px] font-mono text-neutral-600 mt-1 space-y-0.5 select-none leading-none">
                          <p>IMEI:862643031465390</p>
                          <p>FCC ID:UDV-2013072402</p>
                          <p>S2-1065J-Z142X</p>
                        </div>
                        
                        {/* Fake qr matrix code */}
                        <div className="absolute right-1 bottom-1 w-5 h-5 bg-black rounded-xs border border-white flex flex-wrap p-0.5">
                          <div className="w-1.5 h-1.5 bg-white"></div>
                          <div className="w-1.5 h-1.5 bg-black"></div>
                          <div className="w-1.5 h-1.5 bg-black"></div>
                          <div className="w-1.5 h-1.5 bg-white"></div>
                        </div>
                      </div>
                      
                      {/* SIM card socket outline */}
                      <div className="h-2 bg-neutral-800 rounded mx-4 border border-neutral-600"></div>
                    </div>
                  </div>

                  {/* FORM FIELDS */}
                  <div className="flex flex-col gap-1.5">
                    <label className="text-[10px] font-mono font-bold text-[#747878] uppercase tracking-wider">
                      MODULE DISPLAY NAME (OPTIONAL)
                    </label>
                    <input 
                      type="text" 
                      placeholder="e.g. Motor Pump" 
                      value={deviceNameInput}
                      onChange={(e) => setDeviceNameInput(e.target.value)}
                      className="bg-white border border-[#c4c7c7] rounded-lg px-3 py-3 text-sm text-[#1c1b1b] focus:outline-none focus:border-[#005baf] font-sans tracking-wide"
                    />
                  </div>

                  <div className="flex flex-col gap-1.5">
                    <label className="text-[10px] font-mono font-bold text-[#747878] uppercase tracking-wider">
                      15-DIGIT IMEI NUMBER
                    </label>
                    <input 
                      type="text" 
                      placeholder="XXXXX XXXXX XXXXX" 
                      value={imeiInput}
                      onChange={handleImeiChange}
                      className="bg-white border border-[#c4c7c7] rounded-lg px-4 py-3.5 text-center text-lg font-mono font-bold tracking-widest text-neutral-800 focus:outline-none focus:border-[#005baf]"
                    />
                  </div>

                  {/* REMEMBER CHECKBOX */}
                  <label className="flex items-center gap-3 py-2 cursor-pointer select-none">
                    <input 
                      type="checkbox" 
                      checked={isRememberedInput}
                      onChange={(e) => setIsRememberedInput(e.target.checked)}
                      className="w-4 h-4 accent-neutral-900 rounded"
                    />
                    <span className="text-xs text-[#444748] font-medium font-sans">
                      Remember this device for future diagnostics
                    </span>
                  </label>

                  {/* BEIGE WARNING CARD (Matching screenshot) */}
                  <div className="bg-[#fcf5e3] border border-[#eedab6] rounded-xl p-3.5 flex gap-3 text-xs text-[#8c6d1f]">
                    <AlertTriangle className="w-5 h-5 shrink-0 text-[#8c6d1f] mt-0.5" />
                    <p className="leading-relaxed font-sans">
                      IMEI is required to identify your device on MQTT broker.
                    </p>
                  </div>

                  {/* ACTION SUBMIT BUTTON */}
                  <button 
                    type="submit"
                    className="w-full bg-[#1c1b1b] hover:bg-neutral-800 text-white rounded-xl py-4 uppercase text-xs font-mono font-bold tracking-widest active:scale-95 transition cursor-pointer mt-2 flex items-center justify-center gap-2"
                  >
                    <Plus className="w-4.5 h-4.5" /> VERIFY & CONNECT DEVICE
                  </button>

                </form>
              )}

            </section>
          )}

          {/* HISTORY TAB */}
          {currentTab === 'history' && (
            <section className="flex flex-col gap-3 animate-fadeIn flex-1">
              <div>
                <h2 className="text-lg font-sans font-bold text-neutral-900">Events History</h2>
                <p className="text-xs text-neutral-500">Live feed of incoming telemetry and commands</p>
              </div>

              {/* Log List View */}
              <div className="flex-1 overflow-y-auto max-h-[580px] pr-1 flex flex-col gap-2 mt-2">
                {logs.length === 0 ? (
                  <div className="text-center py-12 text-neutral-400 bg-white p-6 rounded-xl border border-neutral-100 italic">
                    Log stream holds no telemetry events. Activate the simulator in Settings or publish data using your ESP32 module!
                  </div>
                ) : (
                  logs.map(log => (
                    <div 
                      key={log.id} 
                      className={`p-3 bg-white border rounded-xl shadow-xs transition flex flex-col gap-1.5 ${
                        log.type === 'incoming' 
                          ? 'border-l-4 border-l-emerald-500 border-neutral-200/60' 
                          : log.type === 'ack'
                            ? 'border-l-4 border-l-blue-500 border-neutral-200/60'
                            : log.type === 'command_sent'
                              ? 'border-l-4 border-l-amber-500 border-neutral-200/60 font-medium'
                              : 'border-l-4 border-l-neutral-400 border-neutral-200/60'
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <span className={`text-[9px] font-mono px-2 py-0.5 rounded-full uppercase ${
                          log.source === 'MQTT' 
                            ? 'bg-neutral-100 text-neutral-800 font-bold' 
                            : 'bg-indigo-50 text-indigo-700'
                        }`}>
                          {log.source} {log.topic ? `• ${log.topic}` : ''}
                        </span>
                        <span className="text-[10px] font-mono text-neutral-400">
                          {new Date(log.timestamp).toLocaleTimeString()}
                        </span>
                      </div>

                      <div className="text-xs text-neutral-800 leading-normal">
                        <strong>IMEI {log.imei.substring(0, 5)}...:</strong> {log.summary}
                      </div>

                      {/* Expandable nested debug segment */}
                      <details className="text-[10px] font-mono text-neutral-500 bg-neutral-52 p-1.5 rounded cursor-pointer select-none">
                        <summary className="hover:text-black">View complete JSON payload</summary>
                        <pre className="mt-1 text-[9px] bg-neutral-900 text-neutral-300 p-2 rounded overflow-x-auto text-left leading-normal whitespace-pre-wrap">
                          {JSON.stringify(log.details, null, 2)}
                        </pre>
                      </details>
                    </div>
                  ))
                )}
              </div>

              {/* Utility reset buttons */}
              {logs.length > 0 && (
                <button 
                  onClick={() => setLogs([])}
                  className="mt-2 py-2 border border-neutral-300 text-neutral-700 hover:bg-neutral-100 rounded text-xs font-semibold cursor-pointer"
                >
                  Clear Log Feed
                </button>
              )}
            </section>
          )}

          {/* SETTINGS TAB (Diagnostics & Test simulator) */}
          {currentTab === 'settings' && (
            <section className="flex flex-col gap-4 animate-fadeIn">
              
              <div>
                <h2 className="text-lg font-sans font-bold text-neutral-900">Module Diagnostics</h2>
                <p className="text-xs text-neutral-500">View MQTT subscriptions and developer test vectors</p>
              </div>

              {/* Connections Diagnostics */}
              <div className="bg-white p-4 rounded-xl border border-neutral-200/50 shadow-xs flex flex-col gap-2.5">
                <h3 className="text-xs font-mono font-bold text-[#747878] uppercase tracking-wider">MQTT Broker Profile</h3>
                
                <div className="flex flex-col gap-1.5 text-xs text-[#444748]">
                  <div className="flex justify-between border-b border-neutral-100 pb-1.5">
                    <span>Broker:</span>
                    <strong className="text-neutral-800">broker.emqx.io</strong>
                  </div>
                  <div className="flex justify-between border-b border-neutral-100 pb-1.5">
                    <span>TCP Port:</span>
                    <strong className="text-neutral-800">1883</strong>
                  </div>
                  <div className="flex justify-between border-b border-neutral-100 pb-1.5">
                    <span>Telemetric Topic:</span>
                    <strong className="text-neutral-800">esp32/[IMEI]/data</strong>
                  </div>
                  <div className="flex justify-between border-b border-neutral-100 pb-1.5">
                    <span>Command Topic:</span>
                    <strong className="text-neutral-800">esp32/[IMEI]/command</strong>
                  </div>
                  <div className="flex justify-between">
                    <span>Status:</span>
                    <strong className="text-emerald-700">{mqttStatus}</strong>
                  </div>
                </div>
              </div>

              {/* VIRTUAL ESP32 SIMULATOR CARD (Absolute lifesaver for preview testing) */}
              <div className="bg-white p-4 rounded-xl border border-neutral-200/50 shadow-xs flex flex-col gap-3">
                <div className="flex items-center gap-2.5 text-blue-800">
                  <Sliders className="w-5 h-5 shrink-0" />
                  <h3 className="font-sans font-extrabold text-sm text-neutral-900">Virtual ESP32 Simulator</h3>
                </div>
                
                <p className="text-xs text-neutral-600 leading-relaxed">
                  Trigger reports from a simulated ESP32 device card directly to the server database. Simulates exactly what would happen if a real microcontroller published to the EMQX broker!
                </p>

                {/* Simulated Values Configuration */}
                <div className="grid grid-cols-2 gap-2 mt-1">
                  
                  <div className="flex flex-col gap-1 col-span-2">
                    <label className="text-[9px] font-bold font-mono text-neutral-500">DEVICE IMEI</label>
                    <select 
                      value={simState.imei}
                      onChange={(e) => setSimState(prev => ({ ...prev, imei: e.target.value }))}
                      className="text-xs p-2 bg-neutral-50 border rounded text-neutral-800 outline-none"
                    >
                      <option value="458923321098274">45892 33210 98274 (Screenshot IMEI)</option>
                      <option value="111222333444555">11122 23334 44555 (Generic Test)</option>
                    </select>
                  </div>

                  <div className="flex flex-col gap-1">
                    <label className="text-[9px] font-bold font-mono text-neutral-500">PUMP STATE</label>
                    <select 
                      value={simState.pumpState}
                      onChange={(e) => setSimState(prev => ({ ...prev, pumpState: e.target.value as 'ON' | 'OFF' }))}
                      className="text-xs p-2 bg-neutral-50 border rounded text-neutral-800 outline-none"
                    >
                      <option value="ON">ON</option>
                      <option value="OFF">OFF</option>
                    </select>
                  </div>

                  <div className="flex flex-col gap-1">
                    <label className="text-[9px] font-bold font-mono text-neutral-500">CURRENT (AMPS)</label>
                    <input 
                      type="number" 
                      step="0.1"
                      value={simState.current}
                      onChange={(e) => setSimState(prev => ({ ...prev, current: parseFloat(e.target.value) || 0.0 }))}
                      className="text-xs p-2 bg-neutral-50 border rounded text-neutral-800 outline-none"
                    />
                  </div>

                  <div className="flex flex-col gap-1">
                    <label className="text-[9px] font-bold font-mono text-neutral-500">MOTOR ON</label>
                    <select 
                      value={simState.motorOn}
                      onChange={(e) => setSimState(prev => ({ ...prev, motorOn: e.target.value as 'YES' | 'NO' }))}
                      className="text-xs p-2 bg-neutral-50 border rounded text-neutral-800 outline-none"
                    >
                      <option value="YES">YES</option>
                      <option value="NO">NO</option>
                    </select>
                  </div>

                  <div className="flex flex-col gap-1">
                    <label className="text-[9px] font-bold font-mono text-[#747878]">DRY RUN</label>
                    <select 
                      value={simState.dryRun}
                      onChange={(e) => setSimState(prev => ({ ...prev, dryRun: e.target.value as 'ON' | 'OFF' }))}
                      className="text-xs p-2 bg-neutral-50 border rounded text-neutral-800 outline-none"
                    >
                      <option value="OFF">OFF (NORMAL)</option>
                      <option value="ON">ON (FAULT)</option>
                    </select>
                  </div>

                  <div className="flex flex-col gap-1">
                    <label className="text-[9px] font-bold font-mono text-[#747878]">AUTO ON</label>
                    <select 
                      value={simState.autoOn}
                      onChange={(e) => setSimState(prev => ({ ...prev, autoOn: e.target.value as 'MANUAL' | 'AUTO' }))}
                      className="text-xs p-2 bg-neutral-50 border rounded text-neutral-800"
                    >
                      <option value="MANUAL">MANUAL</option>
                      <option value="AUTO">AUTO</option>
                    </select>
                  </div>

                  <div className="flex flex-col gap-1">
                    <label className="text-[9px] font-bold font-mono text-[#747878]">SIGNAL STRENGTH (0-31)</label>
                    <input 
                      type="number"
                      min="0"
                      max="31"
                      value={simState.signal}
                      onChange={(e) => setSimState(prev => ({ ...prev, signal: parseInt(e.target.value) || 0 }))}
                      className="text-xs p-2 bg-neutral-50 border rounded text-neutral-800"
                    />
                  </div>

                </div>

                {/* Simulator Fire Trigger Buttons */}
                <div className="flex gap-2 mt-2">
                  <button 
                    onClick={() => triggerMockReport(false)}
                    className="flex-1 py-2.5 bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold rounded-lg cursor-pointer flex items-center justify-center gap-1.5 shadow-sm active:scale-95 transition"
                  >
                    <Send className="w-3.5 h-3.5" /> Inject Telemetry
                  </button>
                  <button 
                    onClick={() => triggerMockReport(true)}
                    className="flex-1 py-2.5 bg-neutral-800 hover:bg-neutral-900 text-white text-xs font-bold rounded-lg cursor-pointer flex items-center justify-center gap-1.5 shadow-sm active:scale-95 transition"
                  >
                    <Activity className="w-3.5 h-3.5" /> Inject Command ACK
                  </button>
                </div>

                {/* Specific Physical GPIO34 Pushbutton Simulation */}
                <div className="border-t border-neutral-100 pt-3 mt-1.5 flex flex-col gap-1.5">
                  <span className="text-[10px] font-mono font-bold text-neutral-500 uppercase tracking-wider">GPIO34 Pushbutton Simulation:</span>
                  <div className="flex gap-2">
                    <button
                      onClick={async () => {
                        const rawImei = simState.imei.replace(/\s+/g, '');
                        try {
                          const res = await fetch('/api/devices/mock-mqtt', {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({
                              imei: rawImei,
                              isAck: true,
                              payload: {
                                acknowledgment: 'Pump is ON',
                                pumpState: 'ON',
                                deviceId: rawImei,
                                deviceName: 'Device_' + rawImei.substring(rawImei.length - 6),
                                timestamp: Math.floor(Date.now() / 1000),
                                signal: 28
                              }
                            })
                          });
                          if (res.ok) {
                            triggerNotification('success', 'Simulated: GPIO34 Status Button PRESSED (Pump is ON)');
                            fetchDevices();
                          }
                        } catch (err) {}
                      }}
                      className="flex-1 py-2 bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-bold rounded cursor-pointer transition active:scale-95 text-center flex items-center justify-center gap-1"
                    >
                      🟢 GPIO34 Pressed (Pump ON)
                    </button>
                    <button
                      onClick={async () => {
                        const rawImei = simState.imei.replace(/\s+/g, '');
                        try {
                          const res = await fetch('/api/devices/mock-mqtt', {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({
                              imei: rawImei,
                              isAck: true,
                              payload: {
                                acknowledgment: 'Pump is OFF',
                                pumpState: 'OFF',
                                deviceId: rawImei,
                                deviceName: 'Device_' + rawImei.substring(rawImei.length - 6),
                                timestamp: Math.floor(Date.now() / 1000),
                                signal: 28
                              }
                            })
                          });
                          if (res.ok) {
                            triggerNotification('success', 'Simulated: GPIO34 Status Button RELEASED (Pump is OFF)');
                            fetchDevices();
                          }
                        } catch (err) {}
                      }}
                      className="flex-1 py-2 bg-neutral-700 hover:bg-neutral-600 text-white text-[11px] font-bold rounded cursor-pointer transition active:scale-95 text-center flex items-center justify-center gap-1"
                    >
                      🔴 GPIO34 Released (Pump OFF)
                    </button>
                  </div>
                </div>
              </div>

            </section>
          )}

        </main>

        {/* 3. BOTTOM GRAPHIC NAV BAR (Matches both screenshot layouts precisely) */}
        <footer className="bg-[#fcf9f9] border-t border-[#f1edec] p-2 select-none">
          <nav className="flex justify-around items-center h-16">
            
            <button 
              onClick={() => {
                setCurrentTab('home'); 
                setIsAddingDevice(false);
              }}
              className={`flex flex-col items-center justify-center w-16 h-12 rounded transition ${
                currentTab === 'home' && !selectedDeviceImei
                  ? 'text-neutral-950 font-bold' 
                  : 'text-[#747878] font-medium'
              }`}
            >
              <Home className="w-5.5 h-5.5" />
              <span className="text-[10px] font-sans antialiased mt-1">Home</span>
            </button>

            <button 
              onClick={() => {
                setCurrentTab('devices');
                setIsAddingDevice(true); // default open register screen from Image 1 request
              }}
              className={`flex flex-col items-center justify-center w-18 h-13 rounded transition ${
                currentTab === 'devices' 
                  ? 'bg-black text-white' 
                  : 'text-[#747878] font-medium'
              }`}
            >
              <Activity className="w-5.5 h-5.5" />
              <span className="text-[10px] font-sans antialiased mt-1">Devices</span>
            </button>

            <button 
              onClick={() => {
                setCurrentTab('history'); 
                setSelectedDeviceImei(null);
              }}
              className={`flex flex-col items-center justify-center w-16 h-12 rounded transition ${
                currentTab === 'history' 
                  ? 'text-neutral-950 font-bold' 
                  : 'text-[#747878] font-medium'
              }`}
            >
              <History className="w-5.5 h-5.5" />
              <span className="text-[10px] font-sans antialiased mt-1">History</span>
            </button>

            <button 
              onClick={() => {
                setCurrentTab('settings'); 
                setSelectedDeviceImei(null);
              }}
              className={`flex flex-col items-center justify-center w-16 h-12 rounded transition ${
                currentTab === 'settings' 
                  ? 'text-neutral-950 font-bold' 
                  : 'text-[#747878] font-medium'
              }`}
            >
              <Settings className="w-5.5 h-5.5" />
              <span className="text-[10px] font-sans antialiased mt-1">Settings</span>
            </button>

          </nav>
        </footer>

      </div>
    </div>
  );
}
