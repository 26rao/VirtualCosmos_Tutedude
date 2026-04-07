import { useState, useEffect, useRef } from 'react';
import { socket } from '../socket';

export default function Chat({ connectedPeers, users, myName }) {
  const [activePeerIndex, setActivePeerIndex] = useState(0);
  const [conversations, setConversations] = useState({}); // roomId → messages[]
  const [inputVal, setInputVal] = useState('');
  const bottomRef = useRef(null);
  const roomsRef = useRef({}); // peerId → roomId

  // Track roomIds per peer
  useEffect(() => {
    const onStart = ({ peerId, roomId }) => {
      roomsRef.current[peerId] = roomId;
    };
    const onEnd = ({ peerId }) => {
      delete roomsRef.current[peerId];
    };
    socket.on('chat:start', onStart);
    socket.on('chat:end', onEnd);
    return () => {
      socket.off('chat:start', onStart);
      socket.off('chat:end', onEnd);
    };
  }, []);

  // Incoming messages
  useEffect(() => {
    const onMessage = ({ senderId, senderName, message, timestamp }) => {
      // Find which room this belongs to
      for (const [peerId, roomId] of Object.entries(roomsRef.current)) {
        // We just append to that room's conversation
        setConversations((prev) => {
          const msgs = prev[roomId] || [];
          return { ...prev, [roomId]: [...msgs, { senderId, senderName, message, timestamp, mine: false }] };
        });
        break; // socket.io already delivered to this room only
      }
    };
    socket.on('chat:receive', onMessage);
    return () => socket.off('chat:receive', onMessage);
  }, []);

  // Scroll to bottom on new messages
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [conversations, activePeerIndex]);

  // Reset active index if peer list shrinks
  useEffect(() => {
    if (activePeerIndex >= connectedPeers.length && connectedPeers.length > 0) {
      setActivePeerIndex(connectedPeers.length - 1);
    }
  }, [connectedPeers, activePeerIndex]);

  if (connectedPeers.length === 0) return null;

  const activePeerId = connectedPeers[activePeerIndex] || connectedPeers[0];
  const activeRoomId = roomsRef.current[activePeerId];
  const messages = activeRoomId ? (conversations[activeRoomId] || []) : [];
  const peerUser = users[activePeerId];

  const sendMessage = (e) => {
    e.preventDefault();
    if (!inputVal.trim() || !activeRoomId) return;
    const msg = inputVal.trim();
    socket.emit('chat:send', { roomId: activeRoomId, message: msg, senderName: myName });
    setConversations((prev) => {
      const msgs = prev[activeRoomId] || [];
      return { ...prev, [activeRoomId]: [...msgs, { senderId: socket.id, senderName: myName, message: msg, timestamp: Date.now(), mine: true }] };
    });
    setInputVal('');
  };

  return (
    <div className="chat-panel">
      {/* Header */}
      <div className="chat-header">
        <div className="chat-header-icon">💬</div>
        <div>
          <div className="chat-title">Nearby Chat</div>
          <div className="chat-subtitle">{connectedPeers.length} connection{connectedPeers.length > 1 ? 's' : ''}</div>
        </div>
        <div className="chat-proximity-badge">
          <span className="proximity-dot"></span>
          Near
        </div>
      </div>

      {/* Peer Tabs */}
      {connectedPeers.length > 1 && (
        <div className="chat-tabs">
          {connectedPeers.map((peerId, i) => {
            const peer = users[peerId];
            return (
              <button
                key={peerId}
                className={`chat-tab ${i === activePeerIndex ? 'active' : ''}`}
                onClick={() => setActivePeerIndex(i)}
              >
                <span className="chat-tab-dot" style={{ background: peer?.color || '#6C63FF' }}></span>
                {peer?.name || 'User'}
              </button>
            );
          })}
        </div>
      )}

      {/* Active peer info */}
      {peerUser && (
        <div className="peer-info">
          <div className="peer-avatar" style={{ background: peerUser.color }}>
            {peerUser.name?.charAt(0).toUpperCase()}
          </div>
          <div>
            <div className="peer-name">{peerUser.name}</div>
            <div className="peer-status">✦ In proximity</div>
          </div>
        </div>
      )}

      {/* Messages */}
      <div className="chat-messages">
        {messages.length === 0 && (
          <div className="chat-empty">
            <div className="chat-empty-icon">👋</div>
            <p>Say hello to {peerUser?.name}!</p>
          </div>
        )}
        {messages.map((msg, i) => (
          <div key={i} className={`chat-msg ${msg.mine ? 'mine' : 'theirs'}`}>
            {!msg.mine && <div className="msg-sender">{msg.senderName}</div>}
            <div className="msg-bubble">{msg.message}</div>
            <div className="msg-time">
              {new Date(msg.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
            </div>
          </div>
        ))}
        <div ref={bottomRef} />
      </div>

      {/* Input */}
      <form className="chat-input-form" onSubmit={sendMessage}>
        <input
          className="chat-input"
          type="text"
          placeholder="Type a message..."
          value={inputVal}
          onChange={(e) => setInputVal(e.target.value)}
          autoFocus
        />
        <button className="chat-send-btn" type="submit" aria-label="Send">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
            <line x1="22" y1="2" x2="11" y2="13"></line>
            <polygon points="22 2 15 22 11 13 2 9 22 2"></polygon>
          </svg>
        </button>
      </form>
    </div>
  );
}
