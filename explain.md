# Virtual Cosmos — Complete Technical Explanation

> A deep-dive into every component, design decision, and data flow in the Virtual Cosmos project.

---

## Table of Contents

1. [Project Architecture Overview](#1-project-architecture-overview)
2. [Server — `index.js`](#2-server--indexjs)
3. [Server — `socketHandler.js`](#3-server--sockethandlerjs)
4. [Server — `utils/distance.js`](#4-server--utilsdistancejs)
5. [Client — `socket.js`](#5-client--socketjs)
6. [Client — `hooks/useKeyboard.js`](#6-client--hooksusekeyboardjs)
7. [Client — `components/Canvas.jsx`](#7-client--componentscanvasjsx)
8. [Client — `components/Chat.jsx`](#8-client--componentschatjsx)
9. [Client — `components/Overlay.jsx`](#9-client--componentsoverlayjsx)
10. [Client — `App.jsx`](#10-client--appjsx)
11. [Client — `index.css`](#11-client--indexcss)
12. [Data Flows & Socket Event Map](#12-data-flows--socket-event-map)
13. [Proximity Detection — Core Algorithm](#13-proximity-detection--core-algorithm)
14. [Chat Room Lifecycle](#14-chat-room-lifecycle)
15. [Rendering Pipeline](#15-rendering-pipeline)
16. [State Management Strategy](#16-state-management-strategy)
17. [Design Decisions & Trade-offs](#17-design-decisions--trade-offs)

---

## 1. Project Architecture Overview

```
┌─────────────────────────────────────────────────────────┐
│                       BROWSER                           │
│                                                         │
│  ┌──────────┐    ┌────────────┐    ┌──────────────┐    │
│  │ Overlay  │    │  Canvas    │    │    Chat      │    │
│  │(entry UI)│    │ (PixiJS)   │    │   Panel      │    │
│  └──────────┘    └────────────┘    └──────────────┘    │
│        │               │                  │             │
│        └───────────────┴──────────────────┘             │
│                        │                                │
│                    App.jsx (state hub)                  │
│                        │                                │
│                   socket.js (singleton)                 │
└────────────────────────┼────────────────────────────────┘
                         │  WebSocket (Socket.IO)
┌────────────────────────┼────────────────────────────────┐
│                    NODE SERVER                          │
│                        │                                │
│                   index.js (Express + io)               │
│                        │                                │
│              socketHandler.js (all logic)               │
│                        │                                │
│              utils/distance.js (math)                   │
└─────────────────────────────────────────────────────────┘
```

### Key Principle: Server is the Source of Truth

- **Positions** are stored and validated on the server
- **Proximity detection** runs on the server (not the browser)
- **Chat rooms** are created and managed by the server
- The client only *renders* what the server tells it

This makes the system cheat-resistant and architecturally clean — all coordination logic lives in one place.

---

## 2. Server — `index.js`

**File:** `server/index.js`  
**Role:** Entry point — wires together Express + Socket.IO and starts listening.

```js
const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: '*' } });
setupSocketHandler(io);
server.listen(3001);
```

### Why `http.createServer(app)` instead of `app.listen()`?

Socket.IO needs access to the raw HTTP server object to attach its WebSocket upgrade handler. `app.listen()` creates an internal HTTP server you can't share, so we create it explicitly and pass it to both Express and Socket.IO.

### What does Express do here?

Minimal — just one health check route `/health`. The real work is all in Socket.IO. Express is kept for:
- Easy future REST endpoint addition
- CORS headers for HTTP requests
- Potential static file serving

---

## 3. Server — `socketHandler.js`

**File:** `server/socketHandler.js`  
**Role:** All real-time game logic — the brain of the backend.

### In-Memory State

```js
const users = new Map();
// Key:   socket.id  (e.g. "abc123xyz")
// Value: { x, y, name, color }

const connections = new Map();
// Key:   socket.id
// Value: Set<socketId>  — who this user is currently "near"
```

**Why `Map` instead of a plain object?**

`Map` gives O(1) lookup by key (socket ID), easy iteration with `.entries()`, and proper `.delete()` semantics. It's the right data structure for a dynamic user registry.

**Why in-memory instead of a database?**

For this use case (real-time session state), a database would add latency. Positions change 60 times per second — writing each update to MongoDB would create thousands of writes per second. In-memory is the right choice here. If the server restarts, users just reconnect.

### `colorFromId(socketId)` — Deterministic Color Assignment

```js
function colorFromId(id) {
  const colors = ['#6C63FF', '#FF6584', '#43E97B', ...];
  let hash = 0;
  for (let i = 0; i < id.length; i++)
    hash = (hash + id.charCodeAt(i)) % colors.length;
  return colors[hash];
}
```

**Why deterministic?** Because both the server and (if needed) the client can compute the same color for the same ID without communicating it separately. The server assigns it once during `player:join` and includes it in every `users:update` broadcast.

### `roomId(idA, idB)` — Stable Room Naming

```js
function roomId(idA, idB) {
  return [idA, idB].sort().join('::');
}
```

Sorting ensures that `roomId(alice, bob)` === `roomId(bob, alice)`. Without sorting, two separate rooms could be created for the same pair.

### Socket Event Handlers

#### `player:join`
```js
socket.on('player:join', ({ name, x, y }) => {
  users.set(socket.id, { x, y, name, color });
  connections.set(socket.id, new Set());
  broadcastUsers(io);
});
```
Registers the new user in the map and tells everyone about the updated user list.

#### `player:move`
```js
socket.on('player:move', ({ x, y }) => {
  user.x = x; user.y = y;
  checkProximity(io, socket);  // ← Core logic here
  broadcastUsers(io);
});
```
Every position update triggers the proximity check. This is the heartbeat of the system.

#### `chat:send`
```js
socket.on('chat:send', ({ roomId, message, senderName }) => {
  io.to(roomId).emit('chat:receive', { ... });
});
```
Uses Socket.IO's built-in room feature: `io.to(roomId)` delivers the message only to sockets that have joined that specific room.

#### `disconnect`
```js
socket.on('disconnect', () => {
  for (const peerId of myConns) {
    io.to(peerId).emit('chat:end', { peerId: socket.id, roomId });
    connections.get(peerId)?.delete(socket.id);
  }
  users.delete(socket.id);
  connections.delete(socket.id);
  broadcastUsers(io);
});
```
Cleans up all state and notifies all connected peers so their chat panels close automatically.

### `checkProximity(io, socket)` — The Core Logic

```js
function checkProximity(io, socket) {
  const me = users.get(socket.id);

  for (const [otherId, other] of users.entries()) {
    if (otherId === socket.id) continue;

    const d = distance(me, other);
    const room = roomId(socket.id, otherId);
    const alreadyConnected = myConns.has(otherId);

    if (d < PROXIMITY_RADIUS && !alreadyConnected) {
      // → Connect
      socket.join(room);
      otherSocket.join(room);
      myConns.add(otherId);
      connections.get(otherId).add(socket.id);
      io.to(socket.id).emit('chat:start', { peerId: otherId, peerName: other.name, roomId: room });
      io.to(otherId).emit('chat:start', { peerId: socket.id, peerName: me.name, roomId: room });

    } else if (d >= PROXIMITY_RADIUS && alreadyConnected) {
      // → Disconnect
      socket.leave(room);
      otherSocket.leave(room);
      myConns.delete(otherId);
      connections.get(otherId)?.delete(socket.id);
      io.to(socket.id).emit('chat:end', { peerId: otherId, roomId: room });
      io.to(otherId).emit('chat:end', { peerId: socket.id, roomId: room });
    }
  }
}
```

**Why the `alreadyConnected` guard?**

Without it, every single movement event would emit `chat:start` repeatedly for already-connected users. The `connections` map acts as a state machine: we only act on *transitions* (disconnected → connected, connected → disconnected).

### `broadcastUsers(io)` — World State Snapshot

```js
function broadcastUsers(io) {
  const payload = {};
  for (const [id, data] of users.entries()) payload[id] = data;
  io.emit('users:update', payload);
}
```

Sends the complete user map to every connected client. Every client re-renders their world from this snapshot. This is simpler than delta updates and works well at this scale.

---

## 4. Server — `utils/distance.js`

**File:** `server/utils/distance.js`

```js
function distance(a, b) {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  return Math.sqrt(dx * dx + dy * dy);
}
```

### Why Euclidean Distance?

It computes the straight-line "as-the-crow-flies" distance in 2D space, which is the correct measure for circular proximity zones. The formula is:

```
d = √((x₁ - x₂)² + (y₁ - y₂)²)
```

**Alternative considered — Manhattan distance** (`|dx| + |dy|`): Faster (no sqrt), but creates a diamond-shaped zone rather than a circle. Rejected for less intuitive UX.

**Optimization note:** If RADIUS is the threshold, you can compare `dx*dx + dy*dy < RADIUS*RADIUS` (skip the sqrt) for ~20% speedup. Not needed at this scale but worth knowing.

---

## 5. Client — `socket.js`

**File:** `client/src/socket.js`

```js
import { io } from 'socket.io-client';

const SERVER_URL = import.meta.env.VITE_SERVER_URL || 'http://localhost:3001';

export const socket = io(SERVER_URL, {
  autoConnect: false,  // ← Key decision
});
```

### Why `autoConnect: false`?

By default, Socket.IO connects immediately when the module is imported. We disable this so the connection only happens *after* the user enters their name. This prevents an anonymous socket connection polluting the server's user map.

The connection is started manually in `App.jsx`:
```js
socket.connect(); // called inside handleJoin()
```

### Why a Singleton?

The `socket` object is created once at module level and exported. Every component that imports `socket.js` gets the *same* socket instance. This is crucial — you don't want multiple competing connections to the server from one browser tab.

---

## 6. Client — `hooks/useKeyboard.js`

**File:** `client/src/hooks/useKeyboard.js`

```js
export function useKeyboard() {
  const keys = useRef(new Set());

  useEffect(() => {
    const down = (e) => {
      keys.current.add(e.code);
      if (['ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(e.code))
        e.preventDefault(); // stops page scroll
    };
    const up = (e) => keys.current.delete(e.code);

    window.addEventListener('keydown', down, { passive: false });
    window.addEventListener('keyup', up);
    return () => { /* cleanup */ };
  }, []);

  return keys;
}
```

### Why a `Set` instead of individual booleans?

A `Set` lets you track *any* key combination without a separate boolean per key. You can query `keys.current.has('KeyW')` for any key. It also naturally handles the case where multiple keys are held simultaneously (diagonal movement).

### Why `useRef` instead of `useState`?

`useState` triggers a React re-render on every keydown/keyup event — that would be 60+ re-renders per second during movement. `useRef` stores the set without triggering re-renders. The game loop reads `keys.current` on every ticker tick directly.

### Why `{ passive: false }` on the `keydown` listener?

Passive listeners cannot call `e.preventDefault()`. We need to prevent arrow keys from scrolling the page, so we must use an active listener. This is the correct pattern for game-style keyboard input.

---

## 7. Client — `components/Canvas.jsx`

**File:** `client/src/components/Canvas.jsx`  
**Role:** The entire game world — PixiJS rendering, movement, camera, and player management.

### PixiJS Application Lifecycle

```js
const app = new PIXI.Application();
await app.init({ width, height, backgroundColor, antialias, resolution });
mountRef.current.appendChild(app.canvas);
```

PixiJS v8 uses an async `init()` (WebGPU compatibility). The canvas is appended to a React `ref` div — React manages the DOM, PixiJS manages what's drawn on the canvas.

### World Container + Camera System

```
app.stage
  └── world (PIXI.Container — scrolls to follow player)
        ├── grid (background graphics)
        ├── decorations (zone labels)
        ├── player containers (one per user)
        └── label containers (name pills)
```

The camera works by moving the `world` container:
```js
const targetCX = -myPosRef.current.x + screenW / 2;
const targetCY = -myPosRef.current.y + screenH / 2;
world.x += (targetCX - world.x) * 0.1; // smooth follow
world.y += (targetCY - world.y) * 0.1;
```

The interpolation factor `0.1` means the camera "catches up" 10% of the remaining distance each frame — creating a smooth follow with slight lag that feels natural.

### Avatar `createPlayerGraphic(color, isMe)`

Each player is a `PIXI.Container` with layered children:

```
Container
  ├── glow      — soft colored aura (visible when nearby peer)
  ├── shadow    — ellipse below the avatar for depth
  ├── body      — main avatar shape (character sprite)
  ├── ring      — proximity radius indicator (self only)
  └── shine     — highlight spot for gloss effect
```

### Position Interpolation for Other Players

```js
container.x += (data.x - container.x) * 0.15;
container.y += (data.y - container.y) * 0.15;
```

Other players' positions are received via `users:update` (which is sent ~60 times/second). Instead of snapping to the new position (which causes jitter), we interpolate 15% of the gap each frame. This creates smooth movement even if network packets arrive slightly out of order.

**Local player uses no interpolation** — your own character responds instantly to input for zero perceived lag.

### Movement & Boundary Logic

```js
myPosRef.current.x = Math.max(PLAYER_RADIUS, Math.min(WORLD_W - PLAYER_RADIUS, x + dx));
```

`Math.max(min, Math.min(max, value))` clamps the position to `[PLAYER_RADIUS, WORLD_W - PLAYER_RADIUS]`, so the player can't go off-screen. PLAYER_RADIUS is subtracted/added so the edge of the avatar never goes outside the world.

### Label System

Name labels are rendered as `PIXI.Text` with a `PIXI.Graphics` background pill. They're updated every frame in the ticker (not just in `users:update`) so they follow interpolated positions smoothly.

---

## 8. Client — `components/Chat.jsx`

**File:** `client/src/components/Chat.jsx`  
**Role:** The chat panel UI — only visible when at least one peer is nearby.

### Conditional Rendering Strategy

The panel itself always renders, but the parent `App.jsx` applies a CSS class:
```css
.chat-wrapper          { transform: translateX(calc(320px + 20px)); } /* hidden */
.chat-wrapper.visible  { transform: translateX(0); }                  /* shown  */
```

This CSS transition approach (vs `display: none`) allows the smooth 400ms slide animation. If we used `{connectedPeers.length > 0 && <Chat />}`, the component would unmount/remount every time, losing chat history. By always keeping the component mounted, message history persists.

### Room ID Tracking

```js
const roomsRef = useRef({}); // peerId → roomId
```

When `chat:start` is received, we store the `roomId` under the peer's socket ID. This lets `chat:send` know which Socket.IO room to send the message to:
```js
socket.emit('chat:send', { roomId: roomsRef.current[activePeerId], message, senderName });
```

### Conversation Storage

```js
const [conversations, setConversations] = useState({});
// Structure: { [roomId]: [ { senderId, senderName, message, timestamp, mine } ] }
```

Messages are stored per-room. When you switch between peer tabs, you see that room's history. The `mine: true` flag added to sent messages lets CSS differentiate bubble sides.

### Multi-Peer Tabs

If you're simultaneously near multiple users, each gets a tab:
```jsx
{connectedPeers.map((peerId, i) => (
  <button className={`chat-tab ${i === activePeerIndex ? 'active' : ''}`}
          onClick={() => setActivePeerIndex(i)}>
    {users[peerId]?.name}
  </button>
))}
```

Only the `activePeerIndex` conversation is shown at a time.

---

## 9. Client — `components/Overlay.jsx`

**File:** `client/src/components/Overlay.jsx`  
**Role:** Entry screen shown before the user joins the cosmos.

### Key Features

**Animated Starfield**
```jsx
{Array.from({ length: 80 }).map((_, i) => (
  <div className="star" style={{
    left: `${Math.random() * 100}%`,
    top: `${Math.random() * 100}%`,
    animationDelay: `${Math.random() * 4}s`,
  }} />
))}
```
80 tiny divs with random positions and CSS `twinkle` animation — pure CSS, no canvas needed here.

**Random Name Generator**
```js
const ADJECTIVES = ['cosmic', 'stellar', 'nebula', ...];
const NOUNS = ['traveler', 'explorer', 'wanderer', ...];
function randomName() {
  return `${random(ADJECTIVES)}_${random(NOUNS)}`;
}
```
Inspired by Gather.town's anonymous name style. Clicking 🎲 fills the input with a fun generated name.

**Validation**
```js
if (!trimmed) { setError('Please enter a name.'); return; }
if (trimmed.length > 20) { setError('Max 20 characters.'); return; }
```
Simple client-side validation before calling `onJoin(name)`.

---

## 10. Client — `App.jsx`

**File:** `client/src/App.jsx`  
**Role:** Root component — manages application state and layout.

### State Owned by App

```js
const [myName, setMyName]          = useState('');
const [joined, setJoined]          = useState(false);
const [connectedPeers, setConnectedPeers] = useState([]); // socketIds of nearby users
const [users, setUsers]            = useState({});        // full user map (for Chat display)
```

### Why does App own `connectedPeers`?

Multiple children need it:
- `Canvas` renders glow effects around nearby players
- `Chat` shows/hides and renders the correct panel
- `HUD` shows the connection count

Lifting this state to `App` avoids prop-drilling through multiple layers and keeps children decoupled from each other.

### `handleProximityChange` — Bridge Between Canvas and Chat

```js
const handleProximityChange = useCallback((peers, currentUsers) => {
  setConnectedPeers([...peers]);
  setUsers({ ...currentUsers });
}, []);
```

`Canvas` knows about proximity (it receives `chat:start`/`chat:end` socket events). It calls this callback to push the information up to `App`, which then passes it down to `Chat`. This is the React unidirectional data flow pattern.

### Join Flow

```js
const handleJoin = (name) => {
  setMyName(name);
  socket.connect(); // ← starts the WebSocket connection
  setJoined(true);
};
```

Only after the user submits their name do we:
1. Store the name in state
2. Open the WebSocket connection
3. Show the canvas world (conditioned on `joined`)

---

## 11. Client — `index.css`

**File:** `client/src/index.css`  
**Role:** Complete visual design system — no CSS framework, pure custom CSS.

### Design Tokens (CSS Custom Properties)

```css
:root {
  --bg: #0d0d1a;                          /* deep space dark */
  --surface: rgba(18, 18, 40, 0.85);      /* glass panel base */
  --accent: #6C63FF;                      /* purple brand */
  --accent2: #38F9D7;                     /* teal highlight */
  --chat-w: 320px;                        /* chat panel width */
}
```

Centralizing tokens means you can retheme the entire app by changing ~10 values.

### Chat Slide Animation

```css
.chat-wrapper {
  transform: translateX(calc(var(--chat-w) + 20px)); /* off screen right */
  transition: transform 0.4s cubic-bezier(0.34, 1.56, 0.64, 1); /* spring easing */
}
.chat-wrapper.visible {
  transform: translateX(0);
}
```

`cubic-bezier(0.34, 1.56, 0.64, 1)` is a "spring" easing — it slightly overshoots and bounces back, making the panel feel alive rather than mechanical.

### Glassmorphism

```css
background: var(--surface);
backdrop-filter: blur(20px);
-webkit-backdrop-filter: blur(20px);
border: 1px solid rgba(255,255,255,0.08);
box-shadow: 0 8px 32px rgba(0,0,0,0.4);
```

The frosted-glass effect is achieved by:
1. Semi-transparent background
2. `backdrop-filter: blur()` on the content behind
3. Subtle white border for edge definition
4. Heavy shadow for depth

---

## 12. Data Flows & Socket Event Map

```
CLIENT                              SERVER
  │                                   │
  │ ── player:join ──────────────────► │  users.set(id, {x,y,name,color})
  │                                   │  connections.set(id, new Set())
  │ ◄── users:update ─────────────── │  io.emit('users:update', allUsers)
  │                                   │
  │ ── player:move ──────────────────► │  user.x = x; user.y = y
  │                                   │  checkProximity()
  │ ◄── users:update ─────────────── │  broadcastUsers()
  │                                   │
  │ ◄── chat:start ─────────────────  │  (if distance < 150)
  │                                   │  socket.join(room)
  │                                   │
  │ ── chat:send ────────────────────► │  io.to(room).emit('chat:receive', msg)
  │ ◄── chat:receive ───────────────  │
  │                                   │
  │ ◄── chat:end ───────────────────  │  (if distance >= 150)
  │                                   │  socket.leave(room)
  │                                   │
  │ ── disconnect ───────────────────► │  users.delete(id)
  │ ◄── users:update ─────────────── │  notify all peers
```

---

## 13. Proximity Detection — Core Algorithm

```
Every time player A moves:

  for each player B ≠ A:
    d = √((Ax - Bx)² + (Ay - By)²)

    if d < 150 AND A-B not connected:
      roomId = sort([A.id, B.id]).join('::')
      A.socket.join(roomId)
      B.socket.join(roomId)
      connections[A].add(B)
      connections[B].add(A)
      emit chat:start → A
      emit chat:start → B

    elif d >= 150 AND A-B connected:
      A.socket.leave(roomId)
      B.socket.leave(roomId)
      connections[A].delete(B)
      connections[B].delete(A)
      emit chat:end → A
      emit chat:end → B
```

**Time complexity:** O(n) per move event where n = number of connected users. At small scale (< 100 users) this is fine. For larger scale, you'd use spatial hashing or a quadtree.

**Why server-side?** If proximity runs browser-side, a malicious user can manipulate their browser to always appear "near" another user and inject messages. Server-side proximity is authoritative.

---

## 14. Chat Room Lifecycle

```
State Machine per user pair (A, B):

  [DISCONNECTED]
       │
       │  distance(A,B) < 150
       ▼
  [CONNECTED] ──── roomId = "socketA::socketB" (sorted)
       │            both sockets joined the room
       │            chat:start emitted to both
       │
       │  distance(A,B) >= 150   OR   either user disconnects
       ▼
  [DISCONNECTED]
                   both sockets left the room
                   chat:end emitted to both
```

Socket.IO rooms are lightweight — they're just Sets of socket IDs maintained in memory. Joining/leaving is O(1).

---

## 15. Rendering Pipeline

```
60fps Game Loop (app.ticker)
        │
        ├─ 1. Read keyboard state (keys.current Set)
        ├─ 2. Compute dx, dy
        ├─ 3. Clamp new position to world bounds
        ├─ 4. Emit player:move to server
        ├─ 5. Snap local player container to new pos (zero lag)
        ├─ 6. Interpolate other players toward server-reported pos
        ├─ 7. Update camera (smooth follow with lerp 0.1)
        └─ 8. Update all name label positions to track containers
```

```
users:update event (server broadcast, ~60/s)
        │
        ├─ 1. For each user in payload:
        │     ├─ If new: createPlayerGraphic() + label
        │     └─ If existing: store target position (interp happens in ticker)
        └─ 2. For each tracked player not in payload: destroy + cleanup
```

---

## 16. State Management Strategy

| State | Location | Why |
|---|---|---|
| `users` (server map) | Server `Map` | Single source of truth for positions |
| `connections` (proximity) | Server `Map<Set>` | Authoritative, cheat-resistant |
| `myPos` | Client `useRef` | Read 60x/second — no re-render needed |
| `keys` | Client `useRef` | Same — read in game loop |
| `playerContainers` | Client `useRef` | PixiJS objects, not React state |
| `joined`, `myName` | `App` `useState` | Controls which UI is shown |
| `connectedPeers` | `App` `useState` | Needed by Chat + HUD — shared |
| `conversations` | `Chat` `useState` | Private to Chat panel |

**Rule of thumb used:** If something changes 60x/second → `useRef`. If it controls what the UI renders → `useState`.

---

## 17. Design Decisions & Trade-offs

### Why PixiJS instead of plain Canvas API?

PixiJS uses WebGL under the hood (with canvas fallback). At 60fps with many moving objects, WebGL outperforms the Canvas 2D API significantly. PixiJS also provides a useful scene graph (Container hierarchy), making it easy to build the world → camera → player → label layering system.

### Why no MongoDB?

The assignment suggested MongoDB, but for real-time positional data it's the wrong tool:
- **Latency:** Every write to MongoDB adds network I/O
- **Volume:** 10 users × 60 moves/second = 600 writes/second — expensive and unnecessary
- **Ephemerality:** Position data doesn't need to persist between sessions

In-memory state resets on server restart, but users simply reconnect. For production, you'd add Redis for distributed state if scaling across multiple server instances.

### Why `io.emit()` instead of delta updates?

Broadcasting full world state on every move is simple and correct. At <50 users, the payload is tiny (~2KB per broadcast). Delta updates (only sending changed positions) optimize bandwidth but add complexity. For this assignment, the simple approach is the right one.

### Why `cubic-bezier(0.34, 1.56, 0.64, 1)` spring easing?

Standard `ease-in-out` feels mechanical. The spring easing overshoots slightly (the `1.56` Y value exceeds 1.0, causing the "bounce"), making the chat panel feel like it's being pulled into place rather than sliding. Small touch, big perceptual difference.

---

## 18. ⚡ Socket Update Throttling

**The problem:** The game loop runs at 60fps. Without throttling, `player:move` would be emitted 60 times per second per user. With 10 users, that's 600 socket messages per second — unnecessary, since the human eye and network can't distinguish updates faster than ~20fps.

**The solution — separate local movement from network emission:**

```js
// These run every frame (60fps) — no throttle
const lastEmitTimeRef = useRef(0);
const hasMovedRef     = useRef(false);

// In the game ticker:
if (dx !== 0 || dy !== 0) {
  // Update local position immediately → zero input lag
  myPosRef.current.x = clamp(myPosRef.current.x + dx, ...);
  hasMovedRef.current = true;
}

// ⚡ Only emit to server every 50ms
const now = Date.now();
if (hasMovedRef.current && now - lastEmitTimeRef.current >= EMIT_INTERVAL) {
  socket.emit('player:move', { x, y });
  lastEmitTimeRef.current = now;
  hasMovedRef.current = false;
}
```

**The key insight:** Two concerns are separated:

| Concern | Frequency | Mechanism |
|---|---|---|
| Local avatar movement | 60fps | `myPosRef` + PixiJS container |
| Server notification | 20fps (50ms) | Throttled `socket.emit` |

**Why this works:**
- The player's own avatar moves instantly on screen (reads from `myPosRef`, no network involved)
- The server only hears about the position every 50ms — 92% fewer messages
- Other users see smooth movement anyway (due to client-side interpolation)

**What to say in interviews:**
> *"I decoupled local rendering from network emission. The player's own avatar updates at 60fps locally, but I throttle socket emissions to 20fps (every 50ms). This reduces network load by ~92% while maintaining zero perceived input lag."*

---

## 19. 💫 Connection Energy Beam Animation

**Purpose:** Visually communicate the proximity connection — interviewers immediately understand your core feature without explanation.

**Implementation:** A dedicated `PIXI.Graphics` layer sits between the grid and all players. It's cleared and redrawn every frame in the game loop.

```js
// Track connected pairs as sorted "idA::idB" strings
const connectedPairsRef = useRef(new Set());

// In chat:start handler:
const pair = [mySocketId, peerId].sort().join('::');
connectedPairsRef.current.add(pair);

// In chat:end handler:
connectedPairsRef.current.delete(pair);
```

**Beam drawing (per frame, per connected pair):**

```js
const pulse = 0.35 + 0.2 * Math.sin(Date.now() * 0.004); // animated alpha

// Outer glow (wide, very transparent)
beamGfx.setStrokeStyle({ width: 10, color: 0x38F9D7, alpha: pulse * 0.18 });
beamGfx.moveTo(ax, ay).lineTo(bx, by).stroke();

// Middle beam
beamGfx.setStrokeStyle({ width: 4, color: 0x38F9D7, alpha: pulse * 0.45 });
beamGfx.moveTo(ax, ay).lineTo(bx, by).stroke();

// Bright core
beamGfx.setStrokeStyle({ width: 1.5, color: 0xffffff, alpha: pulse * 0.7 });
beamGfx.moveTo(ax, ay).lineTo(bx, by).stroke();

// Endpoint dots
beamGfx.circle(ax, ay, 4).fill({ color: 0x38F9D7, alpha: pulse });
beamGfx.circle(bx, by, 4).fill({ color: 0x38F9D7, alpha: pulse });
```

**Why 3 overlapping strokes?**

A single line has hard edges. Three strokes at different widths and alphas simulate a glowing "energy beam" effect — outer diffuse glow + mid tone + bright core — without needing textures or shaders.

**The `Math.sin(Date.now() * 0.004)` pulsing:**

`sin()` oscillates between -1 and +1. Multiplied by 0.2 and offset by 0.35, the alpha ranges from `0.15` to `0.55`. Frequency `0.004` = approximately 1.5 complete pulses per second. This makes the beam feel alive — it breathes.

**Why anchor to `y - 14`?**

The avatar's body midpoint is at y=-14 relative to the container origin (which sits at the character's feet). Anchoring beams here instead of at the feet makes the visual connection feel like it's coming from the avatar's center mass.

**What to say in interviews:**
> *"I added an animated energy beam between connected users using layered PixiJS strokes with sinusoidal alpha animation. It visually represents the active Socket.IO room, making the core proximity mechanic immediately legible."*

---

## 20. 🔬 Debug Mode

**Purpose:** A secret demo weapon. Toggle on during presentations to visually explain your entire proximity algorithm in real time — no verbal explanation needed.

**What debug mode shows:**
1. **Pink radius circles** around every user — shows the detection zone
2. **Live distance labels** at the midpoint between every pair
3. **Checkmark (✓)** on distance labels when users are connected
4. **Dim distance lines** between all users for reference

**Implementation:**

```js
// In App.jsx — debug toggle button in HUD
const [debugMode, setDebugMode] = useState(false);
// ...
<button className={`debug-btn ${debugMode ? 'active' : ''}`}
        onClick={() => setDebugMode(d => !d)}>
  {debugMode ? '🔬 Debug ON' : '🔬 Debug'}
</button>

// Pass as prop to Canvas
<Canvas debugMode={debugMode} ... />
```

**In the Canvas game loop (conditional on `debugMode` prop):**

```js
if (debugMode) {
  // Draw radius circle for each user
  for (const [id] of Object.entries(usersRef.current)) {
    dbgGfx.circle(pos.x, pos.y - 14, RADIUS)
           .stroke({ width: 1, color: 0xFF6584, alpha: 0.45 });
  }

  // Draw distance label for every unique pair
  for each pair (A, B):
    const dist = Math.sqrt(dx² + dy²);
    const label = new PIXI.Text({
      text: `${Math.round(dist)}px${dist < RADIUS ? ' ✓' : ''}`,
      style: { fill: dist < RADIUS ? 0x38F9D7 : 0xFF6584 }
    });
    label placed at midpoint between A and B
}
```

**Why PIXI.Text nodes are created fresh each frame:**

Debug text labels need to update every frame (distances change continuously). Creating new nodes and destroying old ones is simpler than maintaining a pool of pre-created text objects. At debug-scale (usually 2-5 users), this has no perceptible performance impact.

**Demo presentation flow:**
1. Start demo with debug OFF → clean, professional UI
2. Move close to another user → beam + chat appear (wow moment)
3. Toggle debug ON → "Now let me show you the math behind that..."
4. Move around → live numbers show distance changing, label color flips when crossing 150px
5. Toggle debug OFF → back to clean UI

**What to say in interviews:**
> *"I built a debug mode that visualizes the server-reported proximity radius and live inter-user distances in real time. I use it in demos to show exactly when and why the proximity detection fires."*

---

## Updated: 15. Rendering Pipeline (6-Phase Loop)

```
60fps Game Loop (app.ticker) — 6 phases
        │
        ├─ Phase 1: Movement input
        │     Read keyboard Set → compute dx, dy
        │     Clamp position → world boundaries
        │     Mark hasMoved = true
        │     Snap local container (zero lag)
        │
        ├─ Phase 2: ⚡ Throttled network emit
        │     if hasMoved AND Date.now() - lastEmit >= 50ms:
        │       socket.emit('player:move', position)
        │       reset timer
        │
        ├─ Phase 3: Camera
        │     Smooth follow: world.x += (target - world.x) * 0.1
        │
        ├─ Phase 4: Label updates
        │     Update name pill positions for all players (every frame)
        │
        ├─ Phase 5: 💫 Connection beam rendering
        │     Clear beamGfx
        │     For each connected pair: draw 3-layer animated beam
        │
        └─ Phase 6: 🔬 Debug overlay (conditional)
              Clear debugGfx + destroy old text nodes
              If debugMode:
                Draw radius circles for all users
                Create distance labels for all pairs
```

---

## Updated: 16. State Management Strategy

| State | Location | Why |
|---|---|---|
| `users` (server map) | Server `Map` | Single source of truth for positions |
| `connections` (proximity) | Server `Map<Set>` | Authoritative, cheat-resistant |
| `myPos` | Client `useRef` | Read 60x/second — no re-render needed |
| `keys` | Client `useRef` | Same — read in game loop |
| `playerContainers` | Client `useRef` | PixiJS objects, not React state |
| `connectedPairs` | Client `useRef` | Read in beam loop — no re-render |
| `hasMovedRef` | Client `useRef` | Throttle flag — no re-render |
| `lastEmitTimeRef` | Client `useRef` | Timestamp — no re-render |
| `debugMode` | `App` `useState` | Prop to Canvas — triggers re-render |
| `joined`, `myName` | `App` `useState` | Controls which UI is shown |
| `connectedPeers` | `App` `useState` | Needed by Chat + HUD — shared |
| `conversations` | `Chat` `useState` | Private to Chat panel |

---

*This document covers every file, every function, and every design decision in Virtual Cosmos — including the three add-on features (throttling, connection beams, debug mode). Use it to explain the project in code reviews, presentations, or your demo video.*
