# Virtual Cosmos 🌌

> **Real-time proximity-based chat in a 2D virtual world.**  
> Move close to someone → chat connects. Move away → chat disconnects.

[![Stack](https://img.shields.io/badge/Stack-React%20%7C%20PixiJS%20%7C%20Socket.IO-6C63FF?style=flat-square)](https://github.com/26rao/VirtualCosmos_Tutedude)
[![Node](https://img.shields.io/badge/Node.js-18%2B-43E97B?style=flat-square)](https://nodejs.org)
[![License](https://img.shields.io/badge/License-MIT-38F9D7?style=flat-square)](LICENSE)

---

## 📸 Preview

| Entry Screen | In-World | Proximity Chat |
|:---:|:---:|:---:|
| Animated starfield + name input | Astronaut avatars on a 2D canvas | Teal energy beam + auto chat panel |

---

## ✨ Features

- 🧑‍🚀 **Astronaut avatars** — unique color-coded characters rendered in PixiJS
- 📡 **Real-time sync** — all positions broadcast via Socket.IO
- 📏 **Server-side proximity detection** — Euclidean distance, 150px radius
- 💬 **Auto chat** — chat panel slides in/out as users enter/leave proximity
- 💫 **Energy beam** — animated teal beam appears between connected users
- 🔬 **Debug mode** — live proximity circles + distance labels (great for demos)
- ⚡ **Socket throttling** — 50ms emit interval, ~92% fewer network calls
- ✨ **Smooth movement** — other players interpolated at 15% per frame (no jitter)
- 📹 **Camera follow** — world pans smoothly to keep your character centered

---

## 🛠️ Tech Stack

| Layer | Technology |
|---|---|
| Frontend | React + Vite |
| Canvas rendering | PixiJS (WebGL-accelerated) |
| Styling | Vanilla CSS (glassmorphism, custom animations) |
| Real-time | Socket.IO |
| Backend | Node.js + Express |

---

## 🚀 Setup & Run

### Prerequisites
- **Node.js 18+** — [Download here](https://nodejs.org)
- **npm** (comes with Node)

### Step 1 — Clone the repo

```bash
git clone https://github.com/26rao/VirtualCosmos_Tutedude.git
cd VirtualCosmos_Tutedude
```

### Step 2 — Start the backend server

```bash
cd server
npm install
npm run dev
```

> Server starts on **http://localhost:3001**

### Step 3 — Start the frontend (new terminal)

```bash
cd client
npm install
npm run dev
```

> Client starts on **http://localhost:5173**

### Step 4 — Open two tabs

Open **http://localhost:5173** in **two browser tabs** and enter different names.  
Move close to each other with `WASD` to start chatting.

---

## 🎮 Controls

| Key | Action |
|---|---|
| `W` / `↑` | Move up |
| `S` / `↓` | Move down |
| `A` / `←` | Move left |
| `D` / `→` | Move right |
| **🔬 Debug** button | Toggle debug overlay |

---

## 🧠 How It Works

```
Every time a user moves → server receives player:move

Server checks distance between all pairs:
  d = √((x₁−x₂)² + (y₁−y₂)²)

  d < 150px  → join shared Socket.IO room → emit chat:start
  d ≥ 150px  → leave room → emit chat:end
```

**Key design decisions:**
- Proximity detection is **100% server-side** — clients cannot fake their position
- Socket emissions are **throttled to 50ms** — local movement stays 60fps with zero lag
- Other players' positions are **interpolated client-side** — buttery smooth, no jitter

---

## 📁 Project Structure

```
VirtualCosmos_Tutedude/
│
├── client/                     # React + Vite frontend
│   ├── src/
│   │   ├── components/
│   │   │   ├── Canvas.jsx      # PixiJS world, avatars, beam, debug overlay
│   │   │   ├── Chat.jsx        # Proximity chat panel UI
│   │   │   └── Overlay.jsx     # Entry screen (starfield + name input)
│   │   ├── hooks/
│   │   │   └── useKeyboard.js  # WASD key state (useRef — no re-renders)
│   │   ├── socket.js           # Socket.IO singleton (autoConnect: false)
│   │   ├── App.jsx             # Root: state management + debug toggle
│   │   └── index.css           # Full design system (no CSS framework)
│   ├── index.html
│   └── package.json
│
├── server/                     # Node.js + Express backend
│   ├── index.js                # HTTP server + Socket.IO setup
│   ├── socketHandler.js        # All socket events + proximity algorithm
│   ├── utils/
│   │   └── distance.js         # Euclidean distance helper
│   └── package.json
│
├── explain.md                  # Deep technical documentation (all components)
└── README.md                   # This file
```

---

## 🔬 Debug Mode (Demo Tool)

Click the **🔬 Debug** button in the top-left HUD to visualize the proximity algorithm live:

- **Pink circles** — 150px detection radius around every user
- **Distance labels** — live pixel distance at midpoint between each pair
- **✓ checkmark** — confirms when a connection is active

Toggle OFF for the clean UI. Toggle ON to explain the algorithm visually during a demo.

---

## 📖 Documentation

See **[explain.md](./explain.md)** for a full deep-dive covering:
- Every component, hook, and utility function
- Socket event flow diagrams
- Proximity detection algorithm
- Connection beam animation technique
- Socket throttling implementation
- Debug mode design
- State management decisions

---

## 🗺️ Socket Event Map

| Event | Direction | Payload |
|---|---|---|
| `player:join` | Client → Server | `{ name, x, y }` |
| `player:move` | Client → Server | `{ x, y }` *(throttled 50ms)* |
| `users:update` | Server → All | `{ [id]: { x, y, name, color } }` |
| `chat:start` | Server → Pair | `{ peerId, peerName, roomId }` |
| `chat:end` | Server → Pair | `{ peerId, roomId }` |
| `chat:send` | Client → Server | `{ roomId, message, senderName }` |
| `chat:receive` | Server → Room | `{ senderId, senderName, message, timestamp }` |

---

*Built for the Virtual Cosmos assignment — TuteDude.*
