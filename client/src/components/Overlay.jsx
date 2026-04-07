import { useState } from 'react';

const ADJECTIVES = ['cosmic', 'stellar', 'nebula', 'lunar', 'astral', 'void', 'orbit', 'nova'];
const NOUNS = ['traveler', 'explorer', 'wanderer', 'pioneer', 'voyager', 'drifter', 'ranger'];

function randomName() {
  const adj = ADJECTIVES[Math.floor(Math.random() * ADJECTIVES.length)];
  const noun = NOUNS[Math.floor(Math.random() * NOUNS.length)];
  return `${adj}_${noun}`;
}

export default function Overlay({ onJoin }) {
  const [name, setName] = useState('');
  const [error, setError] = useState('');

  const handleSubmit = (e) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) { setError('Please enter a name to join.'); return; }
    if (trimmed.length > 20) { setError('Name must be 20 characters or less.'); return; }
    onJoin(trimmed);
  };

  return (
    <div className="overlay">
      {/* Animated stars background */}
      <div className="stars" aria-hidden="true">
        {Array.from({ length: 80 }).map((_, i) => (
          <div key={i} className="star" style={{
            left: `${Math.random() * 100}%`,
            top: `${Math.random() * 100}%`,
            animationDelay: `${Math.random() * 4}s`,
            width: `${Math.random() * 2 + 1}px`,
            height: `${Math.random() * 2 + 1}px`,
          }} />
        ))}
      </div>

      <div className="overlay-card">
        <div className="overlay-logo">
          <div className="logo-ring">
            <div className="logo-core">✦</div>
          </div>
        </div>

        <h1 className="overlay-title">Virtual Cosmos</h1>
        <p className="overlay-subtitle">
          Move through the cosmos and discover other travelers.<br />
          <span>Get close to connect. Move apart to disconnect.</span>
        </p>

        <form onSubmit={handleSubmit} className="overlay-form">
          <div className="input-group">
            <label htmlFor="username" className="input-label">Your Cosmic Name</label>
            <div className="input-wrapper">
              <span className="input-icon">👤</span>
              <input
                id="username"
                type="text"
                className="overlay-input"
                placeholder="Enter your name..."
                value={name}
                onChange={(e) => { setName(e.target.value); setError(''); }}
                maxLength={20}
                autoFocus
              />
              <button
                type="button"
                className="random-btn"
                onClick={() => { setName(randomName()); setError(''); }}
                title="Random name"
              >
                🎲
              </button>
            </div>
            {error && <p className="input-error">{error}</p>}
          </div>

          <button type="submit" className="join-btn">
            <span>Enter the Cosmos</span>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
              <path d="M5 12h14M12 5l7 7-7 7"/>
            </svg>
          </button>
        </form>

        <div className="overlay-hints">
          <div className="hint"><kbd>W A S D</kbd> or <kbd>↑ ← ↓ →</kbd> to move</div>
          <div className="hint">🟣 Get within <strong>150px</strong> to start chatting</div>
        </div>
      </div>
    </div>
  );
}
