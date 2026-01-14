import React from 'react';

interface VisualizerProps {
  isActive: boolean;
  volume: number; // 0 to 1
}

const Visualizer: React.FC<VisualizerProps> = ({ isActive, volume }) => {
  // Map volume to scale. Base scale 1, max scale 1.5
  const scale = isActive ? 1 + Math.min(volume * 5, 0.5) : 1;
  const glowIntensity = isActive ? 20 + Math.min(volume * 100, 60) : 10;
  
  return (
    <div className="relative flex items-center justify-center w-64 h-64">
      {/* Outer Glow Ring 1 */}
      <div 
        className={`absolute rounded-full border border-blue-500/30 transition-all duration-75 ease-out`}
        style={{
          width: '100%',
          height: '100%',
          transform: `scale(${scale * 1.2})`,
          opacity: isActive ? 0.6 : 0.2
        }}
      />
      
      {/* Outer Glow Ring 2 */}
      <div 
        className={`absolute rounded-full border border-cyan-400/20 transition-all duration-100 ease-out`}
        style={{
          width: '80%',
          height: '80%',
          transform: `scale(${scale * 1.1})`,
          opacity: isActive ? 0.7 : 0.2
        }}
      />

      {/* Core Orb */}
      <div 
        className={`absolute w-32 h-32 rounded-full bg-gradient-to-br from-blue-600 via-cyan-500 to-emerald-400 blur-sm transition-all duration-75 shadow-[0_0_40px_rgba(6,182,212,0.6)]`}
        style={{
          transform: `scale(${scale})`,
          boxShadow: `0 0 ${glowIntensity}px rgba(6, 182, 212, ${isActive ? 0.8 : 0.4})`
        }}
      >
        <div className="absolute inset-0 bg-white/20 rounded-full blur-md" />
      </div>

      {/* Status Text */}
      <div className="absolute mt-48 text-center pointer-events-none">
        <span className={`text-sm tracking-widest uppercase ${isActive ? 'text-cyan-200 animate-pulse' : 'text-gray-600'}`}>
          {isActive ? 'Listening' : 'Standby'}
        </span>
      </div>
    </div>
  );
};

export default Visualizer;