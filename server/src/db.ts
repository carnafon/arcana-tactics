import { Pool } from 'pg';
import crypto from 'crypto';
import {
  applyLpDelta,
  RankDivision,
  RankTierId,
  scoreFromRank,
  UserProfile,
} from '../../shared/src';

const DATABASE_URL = process.env.DATABASE_URL;
let pool: Pool | null = null;
let dbReady = false;

// In-memory fallback when DATABASE_URL is not configured yet (allows instant local POC!)
const memUsers = new Map<string, UserProfile>();
const memGoogleMap = new Map<string, string>(); // googleSub -> userId

export function isDbConnected(): boolean {
  return dbReady;
}

export async function initDb(): Promise<void> {
  if (!DATABASE_URL) {
    console.warn('[DB] DATABASE_URL not set. Running in in-memory mode (Neon ready when env var is set).');
    seedLeaderboardBots();
    return;
  }
  try {
    pool = new Pool({
      connectionString: DATABASE_URL,
      ssl: DATABASE_URL.includes('localhost') ? false : { rejectUnauthorized: false },
      max: 10,
    });
    await pool.query(`
      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        google_sub TEXT UNIQUE,
        email TEXT,
        name TEXT NOT NULL,
        avatar_url TEXT,
        is_guest BOOLEAN DEFAULT FALSE,
        rank_tier TEXT NOT NULL DEFAULT 'escudero',
        rank_division TEXT NOT NULL DEFAULT 'IV',
        lp INTEGER NOT NULL DEFAULT 0,
        wins INTEGER NOT NULL DEFAULT 0,
        top4 INTEGER NOT NULL DEFAULT 0,
        matches_played INTEGER NOT NULL DEFAULT 0,
        created_at TIMESTAMPTZ DEFAULT NOW(),
        updated_at TIMESTAMPTZ DEFAULT NOW()
      );
      CREATE TABLE IF NOT EXISTS matches (
        id TEXT PRIMARY KEY,
        room_code TEXT,
        started_at TIMESTAMPTZ DEFAULT NOW(),
        ended_at TIMESTAMPTZ
      );
      CREATE TABLE IF NOT EXISTS match_players (
        match_id TEXT REFERENCES matches(id) ON DELETE CASCADE,
        user_id TEXT,
        player_name TEXT NOT NULL,
        is_bot BOOLEAN DEFAULT FALSE,
        placement INTEGER NOT NULL,
        lp_delta INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (match_id, player_name)
      );
    `);
    dbReady = true;
    console.log('[DB] Connected to Neon PostgreSQL and schema verified.');
  } catch (err) {
    console.error('[DB] Failed to connect to Neon PostgreSQL, falling back to memory:', err);
    pool = null;
    dbReady = false;
    seedLeaderboardBots();
  }
}

function seedLeaderboardBots() {
  if (memUsers.size > 0) return;
  const seeds: Array<[string, RankTierId, RankDivision, number, number, number]> = [
    ['Lord Sandro', 'gran_campeon', '', 140, 28, 42],
    ['Caterina Ironfist', 'senor_guerra', 'I', 72, 22, 39],
    ['Xeron el Ígneo', 'archimago', 'II', 48, 17, 33],
    ['Gem de AvLee', 'paladin', 'I', 85, 14, 29],
    ['Solmyr', 'caballero', 'II', 61, 9, 24],
    ['Crag Hack', 'aventurero', 'I', 34, 6, 18],
  ];
  for (const [name, tier, div, lp, wins, matches] of seeds) {
    const id = `seed-${name.toLowerCase().replace(/\s+/g, '-')}`;
    memUsers.set(id, {
      id,
      name,
      isGuest: false,
      rankTier: tier,
      rankDivision: div,
      lp,
      wins,
      top4: Math.min(matches, wins + Math.floor((matches - wins) * 0.5)),
      matchesPlayed: matches,
    });
  }
}

function rowToUser(row: any): UserProfile {
  return {
    id: row.id,
    email: row.email ?? undefined,
    name: row.name,
    avatarUrl: row.avatar_url ?? undefined,
    isGuest: Boolean(row.is_guest),
    rankTier: row.rank_tier as RankTierId,
    rankDivision: (row.rank_division ?? '') as RankDivision,
    lp: Number(row.lp ?? 0),
    wins: Number(row.wins ?? 0),
    top4: Number(row.top4 ?? 0),
    matchesPlayed: Number(row.matches_played ?? 0),
  };
}

export async function upsertGoogleUser(params: {
  googleSub: string;
  email?: string;
  name: string;
  avatarUrl?: string;
}): Promise<UserProfile> {
  if (dbReady && pool) {
    const existing = await pool.query('SELECT * FROM users WHERE google_sub = $1', [params.googleSub]);
    if (existing.rows.length > 0) {
      const updated = await pool.query(
        'UPDATE users SET email = $1, avatar_url = $2, updated_at = NOW() WHERE google_sub = $3 RETURNING *',
        [params.email ?? existing.rows[0].email, params.avatarUrl ?? existing.rows[0].avatar_url, params.googleSub]
      );
      return rowToUser(updated.rows[0]);
    }
    const id = `u_${crypto.randomUUID().slice(0, 12)}`;
    const inserted = await pool.query(
      `INSERT INTO users (id, google_sub, email, name, avatar_url, is_guest)
       VALUES ($1, $2, $3, $4, $5, FALSE) RETURNING *`,
      [id, params.googleSub, params.email ?? null, params.name.slice(0, 24), params.avatarUrl ?? null]
    );
    return rowToUser(inserted.rows[0]);
  }
  const existingId = memGoogleMap.get(params.googleSub);
  if (existingId && memUsers.has(existingId)) {
    const u = memUsers.get(existingId)!;
    u.avatarUrl = params.avatarUrl ?? u.avatarUrl;
    u.email = params.email ?? u.email;
    return u;
  }
  const id = `u_${crypto.randomUUID().slice(0, 12)}`;
  const profile: UserProfile = {
    id,
    email: params.email,
    name: params.name.slice(0, 24),
    avatarUrl: params.avatarUrl,
    isGuest: false,
    rankTier: 'escudero',
    rankDivision: 'IV',
    lp: 0,
    wins: 0,
    top4: 0,
    matchesPlayed: 0,
  };
  memGoogleMap.set(params.googleSub, id);
  memUsers.set(id, profile);
  return profile;
}

export async function createGuestUser(name: string): Promise<UserProfile> {
  const cleanName = (name || 'Invitado').trim().slice(0, 22) || 'Invitado';
  const id = `g_${crypto.randomUUID().slice(0, 10)}`;
  const profile: UserProfile = {
    id,
    name: cleanName,
    isGuest: true,
    rankTier: 'escudero',
    rankDivision: 'IV',
    lp: 0,
    wins: 0,
    top4: 0,
    matchesPlayed: 0,
  };
  if (dbReady && pool) {
    await pool.query(
      `INSERT INTO users (id, name, is_guest) VALUES ($1, $2, TRUE)`,
      [id, cleanName]
    );
    return profile;
  }
  memUsers.set(id, profile);
  return profile;
}

export async function getUserById(id: string): Promise<UserProfile | null> {
  if (dbReady && pool) {
    const res = await pool.query('SELECT * FROM users WHERE id = $1', [id]);
    return res.rows.length > 0 ? rowToUser(res.rows[0]) : null;
  }
  return memUsers.get(id) ?? null;
}

export async function recordMatchResult(params: {
  matchId: string;
  roomCode?: string;
  results: Array<{
    userId: string;
    name: string;
    isBot: boolean;
    placement: number;
    lpDelta: number;
  }>;
}): Promise<Map<string, { rankTier: RankTierId; rankDivision: RankDivision; lp: number }>> {
  const updatedRanks = new Map<string, { rankTier: RankTierId; rankDivision: RankDivision; lp: number }>();

  if (dbReady && pool) {
    try {
      await pool.query(
        'INSERT INTO matches (id, room_code, ended_at) VALUES ($1, $2, NOW()) ON CONFLICT (id) DO UPDATE SET ended_at = NOW()',
        [params.matchId, params.roomCode ?? null]
      );
      for (const r of params.results) {
        await pool.query(
          `INSERT INTO match_players (match_id, user_id, player_name, is_bot, placement, lp_delta)
           VALUES ($1, $2, $3, $4, $5, $6)
           ON CONFLICT (match_id, player_name) DO NOTHING`,
          [params.matchId, r.isBot ? null : r.userId, r.name, r.isBot, r.placement, r.lpDelta]
        );
        if (!r.isBot) {
          const user = await getUserById(r.userId);
          if (user) {
            const next = applyLpDelta(user.rankTier, user.rankDivision, user.lp, r.lpDelta);
            await pool.query(
              `UPDATE users SET rank_tier = $1, rank_division = $2, lp = $3,
               wins = wins + $4, top4 = top4 + $5, matches_played = matches_played + 1, updated_at = NOW()
               WHERE id = $6`,
              [next.rankTier, next.rankDivision, next.lp, r.placement === 1 ? 1 : 0, r.placement <= 4 ? 1 : 0, r.userId]
            );
            updatedRanks.set(r.userId, next);
          }
        }
      }
      return updatedRanks;
    } catch (err) {
      console.error('[DB] recordMatchResult error:', err);
    }
  }

  for (const r of params.results) {
    if (!r.isBot) {
      const user = memUsers.get(r.userId);
      if (user) {
        const next = applyLpDelta(user.rankTier, user.rankDivision, user.lp, r.lpDelta);
        user.rankTier = next.rankTier;
        user.rankDivision = next.rankDivision;
        user.lp = next.lp;
        user.matchesPlayed += 1;
        if (r.placement === 1) user.wins += 1;
        if (r.placement <= 4) user.top4 += 1;
        updatedRanks.set(r.userId, next);
      }
    }
  }
  return updatedRanks;
}

export async function getLeaderboard(limit = 50): Promise<UserProfile[]> {
  if (dbReady && pool) {
    const res = await pool.query('SELECT * FROM users WHERE matches_played > 0 OR is_guest = FALSE LIMIT 200');
    const list = res.rows.map(rowToUser);
    list.sort((a, b) => scoreFromRank(b.rankTier, b.rankDivision, b.lp) - scoreFromRank(a.rankTier, a.rankDivision, a.lp));
    return list.slice(0, limit);
  }
  const list = Array.from(memUsers.values());
  list.sort((a, b) => scoreFromRank(b.rankTier, b.rankDivision, b.lp) - scoreFromRank(a.rankTier, a.rankDivision, a.lp));
  return list.slice(0, limit);
}
