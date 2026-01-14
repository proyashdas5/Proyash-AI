import React, { useState, useRef, useEffect, useCallback } from 'react';
import { GoogleGenAI, LiveServerMessage, Modality, FunctionDeclaration, Type } from '@google/genai';
import { ConnectionState, LogEntry } from './types';
import { createAudioBlob, decodeAudioData, base64ToUint8Array } from './utils/audioUtils';
import Visualizer from './components/Visualizer';

// --- Tools Definition ---

const getBatteryFunctionDeclaration: FunctionDeclaration = {
  name: 'getBatteryStatus',
  description: 'Get the current battery level and charging status of the device.',
};

const getCurrentTimeFunctionDeclaration: FunctionDeclaration = {
  name: 'getCurrentTime',
  description: 'Get the current time in readable string format.',
};

const openWebsiteFunctionDeclaration: FunctionDeclaration = {
  name: 'openWebsite',
  description: 'Open a specific website URL in a new tab.',
  parameters: {
    type: Type.OBJECT,
    properties: {
      url: {
        type: Type.STRING,
        description: 'The full URL to open (e.g., https://www.google.com)',
      },
    },
    required: ['url'],
  },
};

const closeTabFunctionDeclaration: FunctionDeclaration = {
  name: 'closeTab',
  description: 'Close the current browser tab or application window.',
};

const shutdownDeviceFunctionDeclaration: FunctionDeclaration = {
  name: 'shutdownDevice',
  description: 'Shut down the device or application.',
};

const restartDeviceFunctionDeclaration: FunctionDeclaration = {
  name: 'restartDevice',
  description: 'Restart the device or reload the application.',
};

const tools = [
  {
    functionDeclarations: [
      getBatteryFunctionDeclaration,
      getCurrentTimeFunctionDeclaration,
      openWebsiteFunctionDeclaration,
      closeTabFunctionDeclaration,
      shutdownDeviceFunctionDeclaration,
      restartDeviceFunctionDeclaration,
    ],
  },
];

// --- Main App ---

export default function App() {
  const [connectionState, setConnectionState] = useState<ConnectionState>(ConnectionState.DISCONNECTED);
  const [volume, setVolume] = useState(0);
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [isShutdown, setIsShutdown] = useState(false);
  
  // Refs for Audio Contexts and Stream Management
  const inputAudioContextRef = useRef<AudioContext | null>(null);
  const outputAudioContextRef = useRef<AudioContext | null>(null);
  const inputStreamRef = useRef<MediaStream | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const inputSourceRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const sessionRef = useRef<any>(null); // To store the Gemini session object
  
  // Audio Playback Queue
  const nextStartTimeRef = useRef<number>(0);
  const scheduledSourcesRef = useRef<Set<AudioBufferSourceNode>>(new Set());

  // --- Tool Implementations ---

  const executeTool = async (name: string, args: any): Promise<any> => {
    addLog('system', `Executing tool: ${name}`);
    
    switch (name) {
      case 'getBatteryStatus':
        if ('getBattery' in navigator) {
          try {
            const battery: any = await (navigator as any).getBattery();
            return {
              level: Math.round(battery.level * 100) + '%',
              charging: battery.charging ? 'Yes' : 'No'
            };
          } catch (e) {
            return { error: 'Battery API not supported or failed.' };
          }
        }
        return { error: 'Battery API not supported on this device.' };

      case 'getCurrentTime':
        return { time: new Date().toLocaleTimeString() };

      case 'openWebsite':
        if (args.url) {
          window.open(args.url, '_blank');
          return { status: 'success', message: `Opened ${args.url}` };
        }
        return { error: 'No URL provided' };

      case 'closeTab':
        try {
          window.close();
          // Fallback if window.close() is blocked (common in non-popup scripts)
          return { status: 'attempted', message: 'Command sent. If the tab stays open, browser security prevented it.' };
        } catch (e) {
          return { error: 'Failed to close tab.' };
        }

      case 'restartDevice':
        // Simulating restart by reloading the app
        setTimeout(() => window.location.reload(), 1000);
        return { status: 'success', message: 'Restarting system...' };

      case 'shutdownDevice':
        // Simulating shutdown by showing black screen
        setIsShutdown(true);
        disconnect();
        return { status: 'success', message: 'Shutting down...' };

      default:
        return { error: 'Unknown tool' };
    }
  };

  const addLog = (sender: 'user' | 'assistant' | 'system', message: string) => {
    setLogs(prev => [...prev.slice(-4), { timestamp: new Date(), sender, message }]);
  };

  // --- Connection Logic ---

  const connect = async () => {
    if (!process.env.API_KEY) {
      addLog('system', 'API Key missing');
      return;
    }

    try {
      setConnectionState(ConnectionState.CONNECTING);
      
      // Initialize Audio Contexts
      const AudioContextClass = window.AudioContext || (window as any).webkitAudioContext;
      inputAudioContextRef.current = new AudioContextClass({ sampleRate: 16000 });
      outputAudioContextRef.current = new AudioContextClass({ sampleRate: 24000 });

      // Get Microphone Stream
      inputStreamRef.current = await navigator.mediaDevices.getUserMedia({ audio: true });

      // Initialize Gemini Client
      const ai = new GoogleGenAI({ apiKey: process.env.API_KEY });
      
      const config = {
        model: 'gemini-2.5-flash-native-audio-preview-12-2025',
        config: {
          responseModalities: [Modality.AUDIO],
          systemInstruction: 'You are a helpful, futuristic AI assistant. You are concise and witty. You can open websites, check battery, tell time, close the tab, restart, and shutdown the "system" (the app). Always address the user as "Proyash sir".',
          tools: tools,
        },
      };

      // Connect to Live API
      const sessionPromise = ai.live.connect({
        ...config,
        callbacks: {
          onopen: () => {
            setConnectionState(ConnectionState.CONNECTED);
            addLog('system', 'Connected to Gemini Live');
            startAudioInput(sessionPromise);
          },
          onmessage: async (message: LiveServerMessage) => {
            // Handle Audio Output
            const base64Audio = message.serverContent?.modelTurn?.parts?.[0]?.inlineData?.data;
            if (base64Audio) {
              await playAudioChunk(base64Audio);
            }

            // Handle Tool Calls
            if (message.toolCall) {
              for (const fc of message.toolCall.functionCalls) {
                const result = await executeTool(fc.name, fc.args);
                // Send response back
                sessionPromise.then(session => {
                  session.sendToolResponse({
                    functionResponses: {
                      id: fc.id,
                      name: fc.name,
                      response: { result },
                    }
                  });
                });
              }
            }
          },
          onclose: () => {
            setConnectionState(ConnectionState.DISCONNECTED);
            addLog('system', 'Connection closed');
            cleanup();
          },
          onerror: (err) => {
            console.error(err);
            setConnectionState(ConnectionState.ERROR);
            addLog('system', 'Error occurred');
            cleanup();
          }
        }
      });

      // Save session reference for cleanup/access if needed
      sessionRef.current = sessionPromise;

    } catch (error) {
      console.error('Connection failed:', error);
      setConnectionState(ConnectionState.ERROR);
      cleanup();
    }
  };

  const startAudioInput = (sessionPromise: Promise<any>) => {
    if (!inputAudioContextRef.current || !inputStreamRef.current) return;

    const ctx = inputAudioContextRef.current;
    const source = ctx.createMediaStreamSource(inputStreamRef.current);
    inputSourceRef.current = source;

    // Use ScriptProcessor for capturing raw PCM (deprecated but required for low-latency streaming in this context)
    const processor = ctx.createScriptProcessor(4096, 1, 1);
    processorRef.current = processor;

    processor.onaudioprocess = (e) => {
      const inputData = e.inputBuffer.getChannelData(0);
      
      // Calculate volume for visualizer
      let sum = 0;
      for (let i = 0; i < inputData.length; i++) {
        sum += inputData[i] * inputData[i];
      }
      const rms = Math.sqrt(sum / inputData.length);
      setVolume(rms);

      // Create blob and send
      const pcmBlob = createAudioBlob(inputData);
      
      sessionPromise.then(session => {
        session.sendRealtimeInput({ media: pcmBlob });
      });
    };

    source.connect(processor);
    processor.connect(ctx.destination);
  };

  const playAudioChunk = async (base64Audio: string) => {
    if (!outputAudioContextRef.current) return;
    
    const ctx = outputAudioContextRef.current;
    try {
      const audioBytes = base64ToUint8Array(base64Audio);
      const audioBuffer = await decodeAudioData(audioBytes, ctx);
      
      // Ensure smooth playback time
      const currentTime = ctx.currentTime;
      if (nextStartTimeRef.current < currentTime) {
        nextStartTimeRef.current = currentTime;
      }

      const source = ctx.createBufferSource();
      source.buffer = audioBuffer;
      source.connect(ctx.destination);
      source.start(nextStartTimeRef.current);
      
      scheduledSourcesRef.current.add(source);
      source.onended = () => {
        scheduledSourcesRef.current.delete(source);
      };

      nextStartTimeRef.current += audioBuffer.duration;
    } catch (e) {
      console.error('Error decoding/playing audio', e);
    }
  };

  const cleanup = () => {
    // Stop Audio Input
    if (processorRef.current) {
      processorRef.current.disconnect();
      processorRef.current = null;
    }
    if (inputSourceRef.current) {
      inputSourceRef.current.disconnect();
      inputSourceRef.current = null;
    }
    if (inputStreamRef.current) {
      inputStreamRef.current.getTracks().forEach(track => track.stop());
      inputStreamRef.current = null;
    }
    if (inputAudioContextRef.current) {
      inputAudioContextRef.current.close();
      inputAudioContextRef.current = null;
    }

    // Stop Audio Output
    scheduledSourcesRef.current.forEach(source => source.stop());
    scheduledSourcesRef.current.clear();
    if (outputAudioContextRef.current) {
      outputAudioContextRef.current.close();
      outputAudioContextRef.current = null;
    }
    nextStartTimeRef.current = 0;
    
    setVolume(0);
  };

  const disconnect = () => {
    if (sessionRef.current) {
        sessionRef.current.then((session: any) => {
            // Try close if available on session, otherwise just cleanup local resources
            if (session.close) session.close();
        }).catch(() => {});
        sessionRef.current = null;
    }
    // Force cleanup
    setConnectionState(ConnectionState.DISCONNECTED);
    cleanup();
  };

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      disconnect();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const isConnected = connectionState === ConnectionState.CONNECTED;

  // Handle Shutdown State
  if (isShutdown) {
    return (
      <div className="min-h-screen bg-black flex items-center justify-center">
        <div className="text-center space-y-4 animate-pulse">
            <div className="w-16 h-16 border-4 border-t-transparent border-red-600 rounded-full mx-auto animate-spin"></div>
            <h1 className="text-red-600 font-mono text-xl tracking-widest">SYSTEM SHUTDOWN</h1>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col items-center justify-between p-6">
      
      {/* Header */}
      <header className="w-full max-w-2xl flex justify-between items-center py-4 border-b border-slate-800">
        <h1 className="text-xl font-bold bg-clip-text text-transparent bg-gradient-to-r from-blue-400 to-emerald-400">
          Gemini Assistant
        </h1>
        <div className="flex items-center gap-2">
          <span className={`w-2 h-2 rounded-full ${isConnected ? 'bg-emerald-500' : 'bg-red-500'}`} />
          <span className="text-xs font-mono text-slate-400 uppercase">{connectionState}</span>
        </div>
      </header>

      {/* Main Visualizer Area */}
      <main className="flex-1 flex flex-col items-center justify-center w-full relative">
        <Visualizer isActive={isConnected} volume={volume} />
        
        {/* Interaction Prompt */}
        {!isConnected && connectionState !== ConnectionState.CONNECTING && (
          <p className="mt-8 text-slate-400 text-sm max-w-xs text-center">
            Tap the microphone to start a conversation. You can ask for time, check battery, open websites, or restart the system.
          </p>
        )}
      </main>

      {/* Logs Overlay */}
      <div className="w-full max-w-lg mb-8 space-y-2">
         {logs.map((log, i) => (
           <div key={i} className={`text-xs p-2 rounded border border-slate-800/50 backdrop-blur-sm 
             ${log.sender === 'system' ? 'text-slate-500 bg-slate-900/50' : 
               log.sender === 'assistant' ? 'text-emerald-300 bg-emerald-900/10' : 'text-blue-300 bg-blue-900/10'}`}>
             <span className="opacity-50 mr-2">[{log.timestamp.toLocaleTimeString().split(' ')[0]}]</span>
             {log.message}
           </div>
         ))}
      </div>

      {/* Controls */}
      <div className="w-full max-w-2xl flex justify-center pb-8">
        <button
          onClick={isConnected ? disconnect : connect}
          disabled={connectionState === ConnectionState.CONNECTING}
          className={`
            relative group p-4 rounded-full transition-all duration-300
            ${isConnected 
              ? 'bg-red-500/10 hover:bg-red-500/20 border border-red-500/50 text-red-500' 
              : 'bg-blue-600 hover:bg-blue-500 text-white shadow-[0_0_30px_rgba(37,99,235,0.3)]'}
          `}
        >
          {connectionState === ConnectionState.CONNECTING ? (
             <svg className="animate-spin h-8 w-8 text-white" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
               <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
               <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
             </svg>
          ) : (
            <svg 
              xmlns="http://www.w3.org/2000/svg" 
              viewBox="0 0 24 24" 
              fill="currentColor" 
              className={`w-8 h-8 ${isConnected ? 'animate-none' : ''}`}
            >
              {isConnected ? (
                <path fillRule="evenodd" d="M4.5 7.5a3 3 0 013-3h9a3 3 0 013 3v9a3 3 0 01-3 3h-9a3 3 0 01-3-3v-9z" clipRule="evenodd" />
              ) : (
                <path d="M8.25 4.5a3.75 3.75 0 117.5 0v8.25a3.75 3.75 0 11-7.5 0V4.5z" />
              )}
            </svg>
          )}
        </button>
      </div>

    </div>
  );
}