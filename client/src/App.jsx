import { useState, useCallback } from 'react';
import { socket } from './socket';
import Canvas from './components/Canvas';
import Chat from './components/Chat';
import Overlay from './components/Overlay';

export default function App() {
  const [myName, setMyName]                   = useState('');
  const [joined, setJoined]                   = useState(false);
  const [connectedPeers, setConnectedPeers]   = useState([]);
  const [users, setUsers]                     = useState({});
  const [debugMode, setDebugMode]             = useState(false);

  const handleJoin = (name) => {
    setMyName(name);
    socket.connect();
    setJoined(true);
  };

  const handleProximityChange = useCallback((peers, currentUsers) => {
    setConnectedPeers([...peers]);
    setUsers({ ...currentUsers });
  }, []);

  return (
    <div className="app-root">
      {!joined && <Overlay onJoin={handleJoin} />}

      {joined && (
        <>
          {/* ── HUD ───────────────────────────────────── */}
          <div className="hud">
            <div className="hud-logo">✦ Virtual Cosmos</div>
            <div className="hud-name">
              <span className="hud-dot"></span>
              {myName}
            </div>
            {connectedPeers.length > 0 && (
              <div className="hud-connections">
                <span className="hud-conn-icon">🔗</span>
                {connectedPeers.length} nearby
              </div>
            )}

            {/* ── Debug Mode Toggle ─────────────────────── */}
            <button
              id="debug-toggle"
              className={`debug-btn ${debugMode ? 'active' : ''}`}
              onClick={() => setDebugMode(d => !d)}
              title="Toggle debug mode — shows proximity radii and distances (press for demo)"
            >
              {debugMode ? '🔬 Debug ON' : '🔬 Debug'}
            </button>
          </div>

          {/* ── Controls hint ─────────────────────────── */}
          <div className="controls-hint">
            <span><kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> or Arrows to move</span>
            {connectedPeers.length === 0 && (
              <span className="controls-tip">Move close to others to chat →</span>
            )}
          </div>

          {/* ── Main canvas ───────────────────────────── */}
          <div className="canvas-wrapper">
            <Canvas
              myName={myName}
              onProximityChange={handleProximityChange}
              debugMode={debugMode}
            />
          </div>

          {/* ── Chat panel ────────────────────────────── */}
          <div className={`chat-wrapper ${connectedPeers.length > 0 ? 'visible' : ''}`}>
            <Chat connectedPeers={connectedPeers} users={users} myName={myName} />
          </div>
        </>
      )}
    </div>
  );
}
