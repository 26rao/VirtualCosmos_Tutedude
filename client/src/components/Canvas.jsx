import { useEffect, useRef, useCallback } from 'react';
import * as PIXI from 'pixi.js';
import { socket } from '../socket';
import { useKeyboard } from '../hooks/useKeyboard';

const SPEED = 4;
const RADIUS = 150;
const PLAYER_RADIUS = 28;
const WORLD_W = 1800;
const WORLD_H = 1200;
const TILE = 60;
const EMIT_INTERVAL = 50; // ms — throttle socket emissions

function drawGrid(gfx) {
  gfx.clear();
  gfx.rect(0, 0, WORLD_W, WORLD_H).fill({ color: 0x0d0d1a });
  gfx.setStrokeStyle({ width: 1, color: 0x1a1a3e, alpha: 0.6 });
  for (let x = 0; x <= WORLD_W; x += TILE) gfx.moveTo(x, 0).lineTo(x, WORLD_H).stroke();
  for (let y = 0; y <= WORLD_H; y += TILE) gfx.moveTo(0, y).lineTo(WORLD_W, y).stroke();
}

/**
 * Draw a cute astronaut/doll character avatar using PixiJS Graphics.
 *
 * Layer order (bottom → top):
 *   glow → shadow → legs → body → arms → helmet → visor → shine → eyes
 *   → antenna (self only) → proximity ring (self only)
 */
function createPlayerGraphic(color, isMe) {
  const container = new PIXI.Container();

  const r = (color >> 16) & 0xff;
  const g = (color >> 8)  & 0xff;
  const b =  color        & 0xff;
  const lighten = (c, a) => Math.min(255, c + a);
  const darken  = (c, a) => Math.max(0,   c - a);
  const colorLight = (lighten(r,60) << 16) | (lighten(g,60) << 8) | lighten(b,60);
  const colorDark  = (darken(r,60)  << 16) | (darken(g,60)  << 8) | darken(b,60);
  const colorSuit  = (darken(r,30)  << 16) | (darken(g,20)  << 8) | darken(b,10);

  // Proximity glow (toggled externally when near another user)
  const glow = new PIXI.Graphics();
  glow.circle(0, -14, PLAYER_RADIUS + 14).fill({ color, alpha: 0.18 });
  glow.visible = false;
  container.addChild(glow);
  container.glowGfx = glow;

  // Ground shadow
  const shadow = new PIXI.Graphics();
  shadow.ellipse(0, 4, 18, 6).fill({ color: 0x000000, alpha: 0.3 });
  container.addChild(shadow);

  // Legs
  const legs = new PIXI.Graphics();
  legs.roundRect(-11, -4, 9, 16, 4).fill({ color: colorSuit });
  legs.roundRect(2, -4, 9, 16, 4).fill({ color: colorSuit });
  legs.roundRect(-12, 8, 11, 7, 3).fill({ color: colorLight });
  legs.roundRect(1, 8, 11, 7, 3).fill({ color: colorLight });
  container.addChild(legs);

  // Body / torso
  const body = new PIXI.Graphics();
  body.roundRect(-14, -20, 28, 26, 6).fill({ color: colorSuit });
  body.roundRect(-7, -16, 14, 10, 3).fill({ color: colorDark });
  body.circle(-4, -11, 2).fill({ color, alpha: 0.9 });
  body.circle(4, -11, 2).fill({ color: 0x38F9D7, alpha: 0.8 });
  container.addChild(body);
  container.bodyGfx = body;

  // Arms
  const arms = new PIXI.Graphics();
  arms.roundRect(-22, -18, 9, 18, 4).fill({ color: colorSuit });
  arms.circle(-17, 0, 5).fill({ color: colorLight });
  arms.roundRect(13, -18, 9, 18, 4).fill({ color: colorSuit });
  arms.circle(17, 0, 5).fill({ color: colorLight });
  container.addChild(arms);

  // Helmet
  const helmet = new PIXI.Graphics();
  helmet.circle(0, -34, 18).fill({ color });
  helmet.ellipse(0, -18, 14, 5).fill({ color: colorLight });
  container.addChild(helmet);

  // Visor
  const visor = new PIXI.Graphics();
  visor.ellipse(0, -34, 11, 9).fill({ color: 0x0a0a2a, alpha: 0.88 });
  container.addChild(visor);

  // Visor shine
  const shine = new PIXI.Graphics();
  shine.ellipse(-4, -38, 4, 3).fill({ color: 0xffffff, alpha: 0.45 });
  container.addChild(shine);

  // Eyes
  const eyes = new PIXI.Graphics();
  eyes.circle(-4, -34, 2).fill({ color: colorLight, alpha: 0.7 });
  eyes.circle(4, -34, 2).fill({ color: colorLight, alpha: 0.7 });
  container.addChild(eyes);

  // Antenna (local player only — makes "you" uniquely identifiable)
  if (isMe) {
    const antenna = new PIXI.Graphics();
    antenna.setStrokeStyle({ width: 2, color: colorLight, alpha: 0.9 });
    antenna.moveTo(0, -52).lineTo(0, -44).stroke();
    antenna.circle(0, -54, 4).fill({ color, alpha: 1 });
    antenna.circle(0, -54, 2).fill({ color: 0xffffff, alpha: 0.8 });
    container.addChild(antenna);
  }

  // Proximity detection ring (local player only)
  if (isMe) {
    const ring = new PIXI.Graphics();
    ring.circle(0, -14, RADIUS).stroke({ width: 1.5, color: 0xffffff, alpha: 0.10 });
    container.addChild(ring);
    container.ringGfx = ring;
  }

  return container;
}

// ─── Canvas Component ────────────────────────────────────────────────────────

export default function Canvas({ myName, onProximityChange, debugMode }) {
  const mountRef    = useRef(null);
  const appRef      = useRef(null);
  const myPosRef    = useRef({ x: WORLD_W / 2, y: WORLD_H / 2 });
  const playerContainersRef = useRef({});  // socketId → PIXI.Container
  const labelContainersRef  = useRef({});  // socketId → { label, labelBg }
  const worldRef    = useRef(null);
  const mySocketIdRef      = useRef(null);
  const usersRef           = useRef({});
  const connectedPeersRef  = useRef(new Set());   // socketIds of nearby users
  const connectedPairsRef  = useRef(new Set());   // "idA::idB" sorted pair strings

  // ── Throttle: only emit move events every 50ms ──
  const lastEmitTimeRef = useRef(0);
  const hasMovedRef     = useRef(false);

  // ── PixiJS layers for overlays ──
  const connectionLinesGfxRef = useRef(null); // animated beams between connected users
  const debugGfxRef           = useRef(null); // debug: radius circles + distance text
  const debugTextsRef         = useRef([]);   // PIXI.Text[] for debug distance labels

  const keys = useKeyboard();

  // Toggle glow aura on nearby players
  const updateGlows = useCallback((connectedSet) => {
    for (const [id, container] of Object.entries(playerContainersRef.current)) {
      if (id === mySocketIdRef.current) continue;
      if (container.glowGfx) container.glowGfx.visible = connectedSet.has(id);
    }
  }, []);

  // ─── Main PixiJS init ─────────────────────────────────────────────────────
  useEffect(() => {
    let destroyed = false;

    async function init() {
      const app = new PIXI.Application();
      await app.init({
        width: mountRef.current.clientWidth,
        height: mountRef.current.clientHeight,
        backgroundColor: 0x0d0d1a,
        antialias: true,
        resolution: window.devicePixelRatio || 1,
        autoDensity: true,
      });
      if (destroyed) { app.destroy(true); return; }
      mountRef.current.appendChild(app.canvas);
      appRef.current = app;

      // World container (camera moves this)
      const world = new PIXI.Container();
      app.stage.addChild(world);
      worldRef.current = world;

      // Background grid
      const grid = new PIXI.Graphics();
      world.addChild(grid);
      drawGrid(grid);

      // ── Connection beams layer (drawn above grid, below players) ──
      const connectionLinesGfx = new PIXI.Graphics();
      world.addChild(connectionLinesGfx);
      connectionLinesGfxRef.current = connectionLinesGfx;

      // ── World decorations ──
      const decorations = [
        { x: 300,  y: 200, label: '☕ Café Corner', color: 0x3a2a1a },
        { x: 900,  y: 150, label: '📚 Library',     color: 0x1a2a3a },
        { x: 1500, y: 250, label: '🎮 Lounge',       color: 0x1a3a2a },
        { x: 200,  y: 800, label: '🌿 Garden',       color: 0x1a3a1a },
        { x: 900,  y: 900, label: '🏛️ Main Hall',   color: 0x2a1a3a },
        { x: 1500, y: 800, label: '🔬 Lab',          color: 0x3a1a2a },
      ];
      for (const d of decorations) {
        const dec = new PIXI.Container();
        const bg  = new PIXI.Graphics();
        bg.roundRect(-60, -35, 120, 70, 12).fill({ color: d.color, alpha: 0.7 });
        bg.roundRect(-60, -35, 120, 70, 12).stroke({ width: 1.5, color: 0xffffff, alpha: 0.1 });
        const text = new PIXI.Text({ text: d.label, style: { fontSize: 12, fill: 0xaaaacc, fontFamily: 'Inter, sans-serif' } });
        text.anchor.set(0.5);
        dec.addChild(bg);
        dec.addChild(text);
        dec.position.set(d.x, d.y);
        world.addChild(dec);
      }

      // ── Debug overlay layer (top-most in world) ──
      const debugGfx = new PIXI.Graphics();
      world.addChild(debugGfx);
      debugGfxRef.current = debugGfx;

      // ── Socket listeners ──
      mySocketIdRef.current = socket.id;
      socket.on('connect', () => { mySocketIdRef.current = socket.id; });

      socket.on('users:update', (users) => {
        usersRef.current = users;

        // Create / update player containers
        for (const [id, data] of Object.entries(users)) {
          const isMe = id === mySocketIdRef.current;

          if (!playerContainersRef.current[id]) {
            const colorHex = parseInt(data.color.replace('#', ''), 16);
            const container = createPlayerGraphic(colorHex, isMe);
            world.addChild(container);
            playerContainersRef.current[id] = container;

            const labelBg = new PIXI.Graphics();
            const label   = new PIXI.Text({
              text: data.name + (isMe ? ' (You)' : ''),
              style: { fontSize: 11, fill: isMe ? 0xffffff : 0xddddff, fontFamily: 'Inter, sans-serif', fontWeight: isMe ? '700' : '500' },
            });
            label.anchor.set(0.5, 0.5);
            world.addChild(labelBg);
            world.addChild(label);
            labelContainersRef.current[id] = { label, labelBg };
          }

          const container = playerContainersRef.current[id];
          if (!isMe) {
            // ✨ Smooth interpolation — 15% per frame toward target
            container.x += (data.x - container.x) * 0.15;
            container.y += (data.y - container.y) * 0.15;
          } else {
            container.x = myPosRef.current.x;
            container.y = myPosRef.current.y;
          }

          // Update label
          const { label, labelBg } = labelContainersRef.current[id];
          label.x = container.x;
          label.y = container.y - 70;
          const lw = label.width + 14, lh = label.height + 7;
          labelBg.clear();
          labelBg.roundRect(label.x - lw/2, label.y - lh/2, lw, lh, 5).fill({ color: 0x000000, alpha: 0.55 });
        }

        // Remove players who left
        for (const id of Object.keys(playerContainersRef.current)) {
          if (!users[id]) {
            world.removeChild(playerContainersRef.current[id]);
            playerContainersRef.current[id].destroy();
            delete playerContainersRef.current[id];
            if (labelContainersRef.current[id]) {
              world.removeChild(labelContainersRef.current[id].label);
              world.removeChild(labelContainersRef.current[id].labelBg);
              labelContainersRef.current[id].label.destroy();
              labelContainersRef.current[id].labelBg.destroy();
              delete labelContainersRef.current[id];
            }
          }
        }

        updateGlows(connectedPeersRef.current);
      });

      // Emit join
      socket.emit('player:join', { name: myName, x: myPosRef.current.x, y: myPosRef.current.y });

      // ── Game loop ──────────────────────────────────────────────────────────
      app.ticker.add(() => {
        if (!mySocketIdRef.current) return;
        const t = Date.now();

        // 1. Movement input
        let dx = 0, dy = 0;
        const k = keys.current;
        if (k.has('KeyW') || k.has('ArrowUp'))    dy -= SPEED;
        if (k.has('KeyS') || k.has('ArrowDown'))   dy += SPEED;
        if (k.has('KeyA') || k.has('ArrowLeft'))   dx -= SPEED;
        if (k.has('KeyD') || k.has('ArrowRight'))  dx += SPEED;

        if (dx !== 0 || dy !== 0) {
          myPosRef.current.x = Math.max(40, Math.min(WORLD_W - 40, myPosRef.current.x + dx));
          myPosRef.current.y = Math.max(70, Math.min(WORLD_H - 20, myPosRef.current.y + dy));
          hasMovedRef.current = true;

          // Move local container immediately (zero lag)
          const me = playerContainersRef.current[mySocketIdRef.current];
          if (me) { me.x = myPosRef.current.x; me.y = myPosRef.current.y; }
        }

        // 2. ⚡ Throttled socket emit — only every 50ms, but position is always current
        if (hasMovedRef.current && t - lastEmitTimeRef.current >= EMIT_INTERVAL) {
          socket.emit('player:move', { x: myPosRef.current.x, y: myPosRef.current.y });
          lastEmitTimeRef.current = t;
          hasMovedRef.current = false;
        }

        // 3. Camera — smooth follow
        const { width: screenW, height: screenH } = app.screen;
        const targetCX = -myPosRef.current.x + screenW / 2;
        const targetCY = -myPosRef.current.y + screenH / 2;
        worldRef.current.x += (targetCX - worldRef.current.x) * 0.1;
        worldRef.current.y += (targetCY - worldRef.current.y) * 0.1;

        // 4. Update ALL label positions (smooth, every frame)
        for (const [id, container] of Object.entries(playerContainersRef.current)) {
          const lbl = labelContainersRef.current[id];
          if (!lbl) continue;
          const { label, labelBg } = lbl;
          const px = (id === mySocketIdRef.current) ? myPosRef.current.x : container.x;
          const py = (id === mySocketIdRef.current) ? myPosRef.current.y : container.y;
          label.x = px; label.y = py - 70;
          const lw = label.width + 14, lh = label.height + 7;
          labelBg.clear();
          labelBg.roundRect(label.x - lw/2, label.y - lh/2, lw, lh, 5).fill({ color: 0x000000, alpha: 0.55 });
        }

        // ── 5. Connection beam animation ──────────────────────────────────
        const beamGfx = connectionLinesGfxRef.current;
        if (beamGfx) {
          beamGfx.clear();
          // Animate: pulsing alpha based on time
          const pulse = 0.35 + 0.2 * Math.sin(t * 0.004);

          for (const pairKey of connectedPairsRef.current) {
            const [idA, idB] = pairKey.split('::');

            const posA = idA === mySocketIdRef.current
              ? { x: myPosRef.current.x, y: myPosRef.current.y }
              : (() => { const c = playerContainersRef.current[idA]; return c ? { x: c.x, y: c.y } : null; })();
            const posB = idB === mySocketIdRef.current
              ? { x: myPosRef.current.x, y: myPosRef.current.y }
              : (() => { const c = playerContainersRef.current[idB]; return c ? { x: c.x, y: c.y } : null; })();

            if (!posA || !posB) continue;

            // Mid-body anchor (y - 14 = mid-torso height on character)
            const ax = posA.x, ay = posA.y - 14;
            const bx = posB.x, by = posB.y - 14;

            // Outer glow beam (wide, very transparent)
            beamGfx.setStrokeStyle({ width: 10, color: 0x38F9D7, alpha: pulse * 0.18 });
            beamGfx.moveTo(ax, ay).lineTo(bx, by).stroke();

            // Mid beam
            beamGfx.setStrokeStyle({ width: 4, color: 0x38F9D7, alpha: pulse * 0.45 });
            beamGfx.moveTo(ax, ay).lineTo(bx, by).stroke();

            // Inner bright core
            beamGfx.setStrokeStyle({ width: 1.5, color: 0xffffff, alpha: pulse * 0.7 });
            beamGfx.moveTo(ax, ay).lineTo(bx, by).stroke();

            // Connection dots at endpoints
            beamGfx.circle(ax, ay, 4).fill({ color: 0x38F9D7, alpha: pulse });
            beamGfx.circle(bx, by, 4).fill({ color: 0x38F9D7, alpha: pulse });
          }
        }

        // ── 6. Debug overlay ─────────────────────────────────────────────
        const dbgGfx = debugGfxRef.current;
        if (dbgGfx) {
          dbgGfx.clear();

          // Clear old debug text nodes
          for (const t of debugTextsRef.current) {
            if (t.parent) t.parent.removeChild(t);
            t.destroy();
          }
          debugTextsRef.current = [];

          if (debugMode) {
            // Draw proximity radius circle for EVERY user
            for (const [id] of Object.entries(usersRef.current)) {
              const isMe = id === mySocketIdRef.current;
              const pos  = isMe
                ? { x: myPosRef.current.x, y: myPosRef.current.y }
                : (() => { const c = playerContainersRef.current[id]; return c ? { x: c.x, y: c.y } : null; })();
              if (!pos) continue;

              dbgGfx
                .circle(pos.x, pos.y - 14, RADIUS)
                .stroke({ width: 1, color: 0xFF6584, alpha: 0.45 });
            }

            // For each unique pair, draw distance label at midpoint
            const ids = Object.keys(usersRef.current);
            for (let i = 0; i < ids.length; i++) {
              for (let j = i + 1; j < ids.length; j++) {
                const idA = ids[i], idB = ids[j];

                const posA = idA === mySocketIdRef.current
                  ? { x: myPosRef.current.x, y: myPosRef.current.y }
                  : (() => { const c = playerContainersRef.current[idA]; return c ? { x: c.x, y: c.y } : null; })();
                const posB = idB === mySocketIdRef.current
                  ? { x: myPosRef.current.x, y: myPosRef.current.y }
                  : (() => { const c = playerContainersRef.current[idB]; return c ? { x: c.x, y: c.y } : null; })();

                if (!posA || !posB) continue;

                const dx2 = posA.x - posB.x, dy2 = posA.y - posB.y;
                const dist = Math.sqrt(dx2*dx2 + dy2*dy2);
                const mx = (posA.x + posB.x) / 2;
                const my = (posA.y + posB.y) / 2 - 14;

                // Dashed line between all users (dim)
                dbgGfx.setStrokeStyle({ width: 1, color: 0xFF6584, alpha: 0.2 });
                dbgGfx.moveTo(posA.x, posA.y - 14).lineTo(posB.x, posB.y - 14).stroke();

                const isConnected = dist < RADIUS;
                const distLabel = new PIXI.Text({
                  text: `${Math.round(dist)}px${isConnected ? ' ✓' : ''}`,
                  style: {
                    fontSize: 10, fill: isConnected ? 0x38F9D7 : 0xFF6584,
                    fontFamily: 'Inter, sans-serif', fontWeight: '600',
                  },
                });
                distLabel.anchor.set(0.5, 0.5);
                distLabel.x = mx; distLabel.y = my;
                world.addChild(distLabel);
                debugTextsRef.current.push(distLabel);
              }
            }
          }
        }
      });

      // Resize handler
      const onResize = () => {
        if (mountRef.current) app.renderer.resize(mountRef.current.clientWidth, mountRef.current.clientHeight);
      };
      window.addEventListener('resize', onResize);
      return () => window.removeEventListener('resize', onResize);
    }

    init();

    return () => {
      destroyed = true;
      socket.off('users:update');
      socket.off('connect');
      for (const t of debugTextsRef.current) t.destroy();
      debugTextsRef.current = [];
      if (appRef.current) {
        appRef.current.destroy(true, { children: true });
        appRef.current = null;
      }
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [myName]);

  // ── Proximity state changes (from server events) ──────────────────────────
  useEffect(() => {
    const onStart = ({ peerId, roomId }) => {
      connectedPeersRef.current.add(peerId);
      // Track pair key for connection beam rendering
      const pair = [mySocketIdRef.current, peerId].sort().join('::');
      connectedPairsRef.current.add(pair);
      updateGlows(connectedPeersRef.current);
      onProximityChange(Array.from(connectedPeersRef.current), usersRef.current);
    };
    const onEnd = ({ peerId }) => {
      connectedPeersRef.current.delete(peerId);
      const pair = [mySocketIdRef.current, peerId].sort().join('::');
      connectedPairsRef.current.delete(pair);
      updateGlows(connectedPeersRef.current);
      onProximityChange(Array.from(connectedPeersRef.current), usersRef.current);
    };
    socket.on('chat:start', onStart);
    socket.on('chat:end',   onEnd);
    return () => {
      socket.off('chat:start', onStart);
      socket.off('chat:end',   onEnd);
    };
  }, [onProximityChange, updateGlows]);

  return (
    <div
      ref={mountRef}
      style={{ width: '100%', height: '100%', overflow: 'hidden', background: '#0d0d1a' }}
    />
  );
}
