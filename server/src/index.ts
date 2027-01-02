import 'dotenv/config';
import express from 'express';
import http from 'http';
import path from 'path';
import cors from 'cors';
import { Server, Socket } from 'socket.io';
import {
  MATCHMAKING_WAIT_SECONDS,
  MAX_PLAYERS,
  QueueStatus,
  RoomState,
  UserProfile,
} from '../../shared/src';
import {
  createGuestUser,
  getLeaderboard,
  getUserById,
  initDb,
  isDbConnected,
  upsertGoogleUser,
} from './db';
import { getGoogleClientId, signToken, verifyGoogleCredential, verifyToken } from './auth';
import { MatchInstance } from './gameEngine';

const PORT = Number(process.env.PORT || 3001);
const app = express();
app.use(cors());
app.use(express.json());

const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: '*', methods: ['GET', 'POST'] },
});

// Active state maps
const userSockets = new Map<string, Socket>(); // userId -> Socket
const socketUsers = new Map<string, UserProfile>(); // socketId -> UserProfile
const rooms = new Map<string, { state: RoomState; memberIds: string[] }>();
const matches = new Map<string, MatchInstance>();
const userToMatch = new Map<string, string>();
const userToRoom = new Map<string, string>();

// Matchmaking Queue (auto-fill with bots after 60 seconds!)
let queue: UserProfile[] = [];
let queueStartedAt: number | null = null;
let queueInterval: NodeJS.Timeout | null = null;

function generateRoomCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 6; i++) code += chars[Math.floor(Math.random() * chars.length)];
  return rooms.has(code) ? generateRoomCode() : code;
}

function leaveCurrentMatch(userId: string) {
  const oldMatchId = userToMatch.get(userId);
  if (!oldMatchId) return;
  userToMatch.delete(userId);
  const oldMatch = matches.get(oldMatchId);
  if (oldMatch) {
    oldMatch.markPlayerLeft(userId);
    // Destroy abandoned match immediately so its timers stop and can never leak!
    if (oldMatch.getHumanPlayerIds().length === 0) {
      oldMatch.destroy();
      matches.delete(oldMatchId);
    }
  }
}

function leaveCurrentRoom(userId: string) {
  const oldCode = userToRoom.get(userId);
  if (!oldCode || !rooms.has(oldCode)) return;
  const old = rooms.get(oldCode)!;
  old.memberIds = old.memberIds.filter((id) => id !== userId);
  userToRoom.delete(userId);
  if (old.memberIds.length === 0) {
    rooms.delete(oldCode);
  } else {
    if (old.state.hostId === userId) old.state.hostId = old.memberIds[0];
    broadcastRoom(oldCode);
  }
}

function broadcastMatch(match: MatchInstance) {
  for (const uid of match.getHumanPlayerIds()) {
    // Double-lock: never send state for a match the user already exited!
    if (userToMatch.get(uid) !== match.id) continue;
    const sock = userSockets.get(uid);
    if (sock) sock.emit('game:state', match.getSnapshotFor(uid));
  }
}

function launchMatch(participants: UserProfile[], roomCode?: string) {
  for (const u of participants) {
    removeFromQueue(u.id);
    leaveCurrentMatch(u.id);
    leaveCurrentRoom(u.id);
  }
  const match = new MatchInstance(
    participants.map((u) => ({
      id: u.id,
      name: u.name,
      avatarUrl: u.avatarUrl,
      isBot: false,
      rankTier: u.rankTier,
      rankDivision: u.rankDivision,
      lp: u.lp,
    })),
    roomCode,
    (m) => broadcastMatch(m),
    (matchId) => {
      const m = matches.get(matchId);
      if (m) {
        for (const [uid, mid] of Array.from(userToMatch.entries())) {
          if (mid === matchId) userToMatch.delete(uid);
        }
        m.destroy();
        matches.delete(matchId);
      }
    }
  );
  matches.set(match.id, match);
  for (const u of participants) {
    userToMatch.set(u.id, match.id);
    const sock = userSockets.get(u.id);
    if (sock) sock.emit('match:started', { matchId: match.id });
  }
  broadcastMatch(match);
}

function broadcastQueueStatus() {
  const secondsRemaining =
    queue.length === 0 || !queueStartedAt
      ? MATCHMAKING_WAIT_SECONDS
      : Math.max(0, MATCHMAKING_WAIT_SECONDS - Math.floor((Date.now() - queueStartedAt) / 1000));

  for (const u of queue) {
    const sock = userSockets.get(u.id);
    if (sock) {
      const status: QueueStatus = {
        inQueue: true,
        playersFound: queue.length,
        maxPlayers: MAX_PLAYERS,
        secondsRemaining,
        totalWaitSeconds: MATCHMAKING_WAIT_SECONDS,
      };
      sock.emit('queue:status', status);
    }
  }
}

function tickQueue() {
  if (queue.length === 0) {
    queueStartedAt = null;
    if (queueInterval) {
      clearInterval(queueInterval);
      queueInterval = null;
    }
    return;
  }

  const elapsedSec = queueStartedAt ? (Date.now() - queueStartedAt) / 1000 : 0;
  if (queue.length >= MAX_PLAYERS || elapsedSec >= MATCHMAKING_WAIT_SECONDS) {
    const batch = queue.splice(0, MAX_PLAYERS);
    queueStartedAt = queue.length > 0 ? Date.now() : null;
    launchMatch(batch);
  }
  broadcastQueueStatus();
}

function removeFromQueue(userId: string) {
  queue = queue.filter((u) => u.id !== userId);
  if (queue.length === 0) queueStartedAt = null;
  broadcastQueueStatus();
}

function rebuildRoomSeats(room: { state: RoomState; memberIds: string[] }) {
  const seats = [];
  for (let i = 0; i < MAX_PLAYERS; i++) {
    const uid = room.memberIds[i];
    if (uid) {
      const sock = userSockets.get(uid);
      const profile = sock ? socketUsers.get(sock.id) : undefined;
      seats.push({
        seatIndex: i,
        playerId: uid,
        name: profile?.name ?? 'Jugador',
        avatarUrl: profile?.avatarUrl,
        isHost: uid === room.state.hostId,
        isBot: false,
        rankTier: profile?.rankTier ?? 'escudero',
        rankDivision: profile?.rankDivision ?? 'IV',
      });
    } else {
      seats.push({
        seatIndex: i,
        playerId: null,
        name: room.state.autoFillBots ? `Bot ${i + 1}` : null,
        isHost: false,
        isBot: room.state.autoFillBots,
      });
    }
  }
  room.state.seats = seats;
}

function broadcastRoom(code: string) {
  const room = rooms.get(code);
  if (!room) return;
  rebuildRoomSeats(room);
  for (const uid of room.memberIds) {
    const sock = userSockets.get(uid);
    if (sock) sock.emit('room:state', room.state);
  }
}

// ===================== REST API =====================

app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    service: 'arcana-tactics',
    database: isDbConnected() ? 'neon-postgres' : 'in-memory-fallback',
    googleAuthEnabled: Boolean(getGoogleClientId()),
    activeMatches: matches.size,
    queueSize: queue.length,
  });
});

app.get('/api/config', (_req, res) => {
  res.json({
    googleClientId: getGoogleClientId() || null,
    dbMode: isDbConnected() ? 'neon' : 'memory',
  });
});

app.post('/api/auth/google', async (req, res) => {
  try {
    const { credential } = req.body || {};
    if (!credential) return res.status(400).json({ error: 'Falta el token de Google.' });
    const verified = await verifyGoogleCredential(credential);
    const user = await upsertGoogleUser(verified);
    const token = signToken(user);
    res.json({ token, user });
  } catch (err: any) {
    res.status(401).json({ error: err?.message || 'Error verificando cuenta de Google.' });
  }
});

app.post('/api/auth/guest', async (req, res) => {
  try {
    const { name } = req.body || {};
    const user = await createGuestUser(name || 'Invitado');
    const token = signToken(user);
    res.json({ token, user });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Error creando cuenta.' });
  }
});

app.get('/api/auth/me', async (req, res) => {
  const authHeader = req.headers.authorization || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : '';
  const decoded = verifyToken(token);
  if (!decoded) return res.status(401).json({ error: 'No autorizado' });
  const user = await getUserById(decoded.sub);
  if (!user) return res.status(404).json({ error: 'Usuario no encontrado' });
  res.json({ user });
});

app.get('/api/leaderboard', async (_req, res) => {
  try {
    const players = await getLeaderboard(50);
    res.json({ players });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Error cargando clasificación.' });
  }
});

// ===================== SOCKET.IO =====================

io.use(async (socket, next) => {
  const token = socket.handshake.auth?.token as string;
  const decoded = token ? verifyToken(token) : null;
  if (!decoded) return next(new Error('UNAUTHORIZED'));
  const user = await getUserById(decoded.sub);
  if (!user) return next(new Error('USER_NOT_FOUND'));
  socketUsers.set(socket.id, user);
  next();
});

io.on('connection', (socket) => {
  const user = socketUsers.get(socket.id)!;
  userSockets.set(user.id, socket);

  // Rejoin active match if reconnected
  const existingMatchId = userToMatch.get(user.id);
  if (existingMatchId && matches.has(existingMatchId)) {
    socket.emit('match:started', { matchId: existingMatchId });
    socket.emit('game:state', matches.get(existingMatchId)!.getSnapshotFor(user.id));
  }

  // Instant solo match directly vs 7 bots
  socket.on('solo:start', () => {
    launchMatch([user]);
  });

  socket.on('queue:join', () => {
    leaveCurrentMatch(user.id);
    leaveCurrentRoom(user.id);
    if (!queue.some((q) => q.id === user.id)) {
      queue.push(user);
      if (!queueStartedAt) queueStartedAt = Date.now();
      if (!queueInterval) queueInterval = setInterval(tickQueue, 1000);
    }
    tickQueue();
  });

  socket.on('queue:leave', () => {
    removeFromQueue(user.id);
    socket.emit('queue:status', {
      inQueue: false,
      playersFound: queue.length,
      maxPlayers: MAX_PLAYERS,
      secondsRemaining: MATCHMAKING_WAIT_SECONDS,
      totalWaitSeconds: MATCHMAKING_WAIT_SECONDS,
    });
  });

  socket.on('room:create', (opts?: { isPrivate?: boolean; autoFillBots?: boolean }) => {
    removeFromQueue(user.id);
    leaveCurrentMatch(user.id);
    leaveCurrentRoom(user.id);
    const code = generateRoomCode();
    const room = {
      state: {
        code,
        hostId: user.id,
        isPrivate: opts?.isPrivate ?? true,
        autoFillBots: opts?.autoFillBots ?? true,
        seats: [],
        status: 'waiting' as const,
      },
      memberIds: [user.id],
    };
    rooms.set(code, room);
    userToRoom.set(user.id, code);
    broadcastRoom(code);
  });

  socket.on('room:join', (codeRaw: string) => {
    const code = (codeRaw || '').trim().toUpperCase();
    const room = rooms.get(code);
    if (!room) {
      socket.emit('room:error', 'Sala no encontrada.');
      return;
    }
    if (room.state.status !== 'waiting') {
      socket.emit('room:error', 'La partida ya ha comenzado.');
      return;
    }
    if (!room.memberIds.includes(user.id)) {
      if (room.memberIds.length >= MAX_PLAYERS) {
        socket.emit('room:error', 'La sala está llena (8/8).');
        return;
      }
      removeFromQueue(user.id);
      leaveCurrentMatch(user.id);
      leaveCurrentRoom(user.id);
      room.memberIds.push(user.id);
      userToRoom.set(user.id, code);
    }
    broadcastRoom(code);
  });

  socket.on('room:leave', () => {
    leaveCurrentRoom(user.id);
    socket.emit('room:left');
  });

  socket.on('room:start', () => {
    const code = userToRoom.get(user.id);
    if (!code || !rooms.has(code)) return;
    const room = rooms.get(code)!;
    if (room.state.hostId !== user.id) return;
    room.state.status = 'in_game';
    const participants: UserProfile[] = [];
    for (const uid of room.memberIds) {
      const s = userSockets.get(uid);
      const u = s ? socketUsers.get(s.id) : undefined;
      if (u) participants.push(u);
    }
    rooms.delete(code);
    launchMatch(participants, code);
  });

  // In-game actions
  socket.on('game:buy', (slotIndex: number) => {
    const m = matches.get(userToMatch.get(user.id) || '');
    m?.buyUnit(user.id, slotIndex);
  });
  socket.on('game:reroll', () => {
    const m = matches.get(userToMatch.get(user.id) || '');
    m?.rerollShop(user.id);
  });
  socket.on('game:toggleLock', () => {
    const m = matches.get(userToMatch.get(user.id) || '');
    m?.toggleShopLock(user.id);
  });
  socket.on('game:buyXp', () => {
    const m = matches.get(userToMatch.get(user.id) || '');
    m?.buyXp(user.id);
  });
  socket.on('game:sell', (instanceId: string) => {
    const m = matches.get(userToMatch.get(user.id) || '');
    m?.sellUnit(user.id, instanceId);
  });
  socket.on('game:move', (payload: any) => {
    const m = matches.get(userToMatch.get(user.id) || '');
    m?.moveUnit(user.id, payload);
  });
  socket.on('game:leave', () => {
    leaveCurrentMatch(user.id);
  });

  socket.on('disconnect', () => {
    socketUsers.delete(socket.id);
    if (userSockets.get(user.id)?.id === socket.id) userSockets.delete(user.id);
    removeFromQueue(user.id);
  });
});

// Serve built client static files in production
const clientDistPath = path.resolve(__dirname, '../../../../client/dist');
app.use(
  express.static(clientDistPath, {
    setHeaders: (res, filePath) => {
      if (filePath.endsWith('index.html') || filePath.endsWith('sw.js')) {
        res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      }
    },
  })
);
app.get('*', (req, res, next) => {
  if (req.path.startsWith('/api') || req.path.startsWith('/socket.io')) return next();
  // Never return index.html for missing static assets (avoids JS MIME type error)
  if (
    req.path.startsWith('/assets/') ||
    req.path.startsWith('/models/') ||
    req.path.startsWith('/portraits/') ||
    /\.(js|mjs|css|png|jpg|jpeg|svg|glb|gltf|wasm|json|ico|map)$/i.test(req.path)
  ) {
    return res.status(404).send('Not found');
  }
  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
  res.sendFile(path.join(clientDistPath, 'index.html'), (err) => {
    if (err) res.status(200).send('Arcana Tactics API running. Build client/dist to serve web UI.');
  });
});

initDb().then(() => {
  server.listen(PORT, () => {
    console.log(`[Arcana Tactics] Server listening on http://localhost:${PORT}`);
  });
});
