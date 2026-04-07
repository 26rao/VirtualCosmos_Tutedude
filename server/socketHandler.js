const { distance } = require('./utils/distance');

const PROXIMITY_RADIUS = 150; // pixels

// users: Map<socketId, { x, y, name, color }>
const users = new Map();

// connections: Map<socketId, Set<socketId>> – active proximity pairs
const connections = new Map();

/**
 * Generate a deterministic color based on socket id
 */
function colorFromId(id) {
  const colors = [
    '#6C63FF', '#FF6584', '#43E97B', '#38F9D7',
    '#FA709A', '#FEE140', '#30CEF7', '#FF9A9E',
    '#A18CD1', '#FCCB90', '#84FAB0', '#8FD3F4',
  ];
  let hash = 0;
  for (let i = 0; i < id.length; i++) hash = (hash + id.charCodeAt(i)) % colors.length;
  return colors[hash];
}

/**
 * Build a stable room id from two socket ids
 */
function roomId(idA, idB) {
  return [idA, idB].sort().join('::');
}

/**
 * Check proximity for a given user against all others and emit events
 */
function checkProximity(io, socket) {
  const me = users.get(socket.id);
  if (!me) return;

  if (!connections.has(socket.id)) connections.set(socket.id, new Set());
  const myConns = connections.get(socket.id);

  for (const [otherId, other] of users.entries()) {
    if (otherId === socket.id) continue;

    const d = distance(me, other);
    const room = roomId(socket.id, otherId);
    const alreadyConnected = myConns.has(otherId);

    if (d < PROXIMITY_RADIUS && !alreadyConnected) {
      // Connect: join room, update both sides
      socket.join(room);
      const otherSocket = io.sockets.sockets.get(otherId);
      if (otherSocket) otherSocket.join(room);

      myConns.add(otherId);
      if (!connections.has(otherId)) connections.set(otherId, new Set());
      connections.get(otherId).add(socket.id);

      // Notify both
      io.to(socket.id).emit('chat:start', { peerId: otherId, peerName: other.name, roomId: room });
      io.to(otherId).emit('chat:start', { peerId: socket.id, peerName: me.name, roomId: room });

    } else if (d >= PROXIMITY_RADIUS && alreadyConnected) {
      // Disconnect: leave room, update both sides
      socket.leave(room);
      const otherSocket = io.sockets.sockets.get(otherId);
      if (otherSocket) otherSocket.leave(room);

      myConns.delete(otherId);
      connections.get(otherId)?.delete(socket.id);

      // Notify both
      io.to(socket.id).emit('chat:end', { peerId: otherId, roomId: room });
      io.to(otherId).emit('chat:end', { peerId: socket.id, roomId: room });
    }
  }
}

/**
 * Broadcast all user states to every client
 */
function broadcastUsers(io) {
  const payload = {};
  for (const [id, data] of users.entries()) {
    payload[id] = data;
  }
  io.emit('users:update', payload);
}

function setupSocketHandler(io) {
  io.on('connection', (socket) => {
    console.log(`[+] Connected: ${socket.id}`);

    // Player joins with a name
    socket.on('player:join', ({ name, x, y }) => {
      const color = colorFromId(socket.id);
      users.set(socket.id, { x, y, name, color });
      connections.set(socket.id, new Set());
      console.log(`[join] ${name} (${socket.id})`);
      broadcastUsers(io);
    });

    // Player moves
    socket.on('player:move', ({ x, y }) => {
      const user = users.get(socket.id);
      if (!user) return;
      user.x = x;
      user.y = y;

      // Server-side proximity check on every move
      checkProximity(io, socket);
      broadcastUsers(io);
    });

    // Chat message
    socket.on('chat:send', ({ roomId, message, senderName }) => {
      io.to(roomId).emit('chat:receive', {
        senderId: socket.id,
        senderName,
        message,
        timestamp: Date.now(),
      });
    });

    // Disconnect
    socket.on('disconnect', () => {
      console.log(`[-] Disconnected: ${socket.id}`);
      const myConns = connections.get(socket.id) || new Set();

      // Notify all peers that this user disconnected
      for (const peerId of myConns) {
        const room = roomId(socket.id, peerId);
        io.to(peerId).emit('chat:end', { peerId: socket.id, roomId: room });
        connections.get(peerId)?.delete(socket.id);
      }

      users.delete(socket.id);
      connections.delete(socket.id);
      broadcastUsers(io);
    });
  });
}

module.exports = { setupSocketHandler };
