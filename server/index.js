const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const cors = require('cors');
const { setupSocketHandler } = require('./socketHandler');

const app = express();
app.use(cors());
app.use(express.json());

const server = http.createServer(app);
const io = new Server(server, {
  cors: {
    origin: '*',
    methods: ['GET', 'POST'],
  },
});

setupSocketHandler(io);

app.get('/health', (_req, res) => res.json({ status: 'ok', users: 'tracked in memory' }));

const PORT = process.env.PORT || 3001;
server.listen(PORT, () => {
  console.log(`🚀 Virtual Cosmos server running on port ${PORT}`);
});
