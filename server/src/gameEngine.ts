import crypto from 'crypto';
import {
  BENCH_SIZE,
  BOARD_COLS,
  BOARD_ROWS_PER_PLAYER,
  computeGoldInterest,
  GamePhase,
  GameSnapshot,
  getUnitSellValue,
  LEVEL_XP_REQ,
  MatchCombatSnapshot,
  OwnedUnit,
  placementToLpDelta,
  PlayerPublicState,
  POOL_COPIES_BY_COST,
  SHOP_ODDS,
  ShopSlot,
  UnitDefId,
  UNITS,
  UNITS_BY_COST,
} from '../../shared/src';
import { computeActiveTraits, simulateCombat } from './combat';
import { recordMatchResult } from './db';

interface MatchPlayer {
  id: string;
  name: string;
  avatarUrl?: string;
  isBot: boolean;
  hp: number;
  maxHp: number;
  gold: number;
  level: number;
  xp: number;
  streak: number;
  eliminated: boolean;
  placement?: number;
  units: OwnedUnit[];
  shop: ShopSlot[];
  shopLocked: boolean;
  rankTier: any;
  rankDivision: any;
  lp: number;
}

const BOT_NAMES = [
  'Sandro',
  'Caterina',
  'Xeron',
  'Solmyr',
  'Crag Hack',
  'Gem',
  'Tazar',
  'Isra',
  'Gelu',
  'Dracon',
  'Tarnum',
  'Vori',
];

export class MatchInstance {
  readonly id: string;
  readonly roomCode?: string;
  readonly players: MatchPlayer[] = [];
  private pool = new Map<UnitDefId, number>();
  private phase: GamePhase = 'prep';
  private roundNumber = 1;
  private phaseEndsAt = 0;
  private phaseDurationMs = 20000;
  private timer: NodeJS.Timeout | null = null;
  private lastCombats: Record<string, MatchCombatSnapshot> = {};
  private results: GameSnapshot['results'];
  private leftPlayerIds = new Set<string>();
  private onUpdate: (match: MatchInstance) => void;
  private onFinished: (matchId: string) => void;

  constructor(
    participants: Array<{
      id: string;
      name: string;
      avatarUrl?: string;
      isBot: boolean;
      rankTier?: any;
      rankDivision?: any;
      lp?: number;
    }>,
    roomCode: string | undefined,
    onUpdate: (match: MatchInstance) => void,
    onFinished: (matchId: string) => void
  ) {
    this.id = `m_${crypto.randomUUID().slice(0, 10)}`;
    this.roomCode = roomCode;
    this.onUpdate = onUpdate;
    this.onFinished = onFinished;

    // Initialize shared champion pool
    for (const def of Object.values(UNITS)) {
      this.pool.set(def.id, POOL_COPIES_BY_COST[def.cost] ?? 15);
    }

    // Fill up to 8 with bots
    const usedNames = new Set(participants.map((p) => p.name));
    const fullList = [...participants];
    let botIdx = 0;
    while (fullList.length < 8) {
      let bName = `${BOT_NAMES[botIdx % BOT_NAMES.length]} (Bot)`;
      while (usedNames.has(bName)) {
        botIdx++;
        bName = `${BOT_NAMES[botIdx % BOT_NAMES.length]} ${botIdx} (Bot)`;
      }
      botIdx++;
      usedNames.add(bName);
      fullList.push({
        id: `bot_${crypto.randomUUID().slice(0, 8)}`,
        name: bName,
        isBot: true,
        rankTier: 'caballero',
        rankDivision: 'III',
        lp: 40,
      });
    }

    for (const p of fullList) {
      const mp: MatchPlayer = {
        id: p.id,
        name: p.name,
        avatarUrl: p.avatarUrl,
        isBot: p.isBot,
        hp: 100,
        maxHp: 100,
        gold: 10,
        level: 3,
        xp: 0,
        streak: 0,
        eliminated: false,
        units: [],
        shop: [],
        shopLocked: false,
        rankTier: p.rankTier ?? 'escudero',
        rankDivision: p.rankDivision ?? 'IV',
        lp: p.lp ?? 0,
      };
      // Starter 1-cost unit on the board so every round has action immediately
      const starter = this.drawFromPool(1);
      if (starter) {
        mp.units.push({
          instanceId: `u_${crypto.randomUUID().slice(0, 8)}`,
          defId: starter,
          star: 1,
          location: 'board',
          row: 1,
          col: 3,
        });
      }
      mp.shop = this.rollShopFor(mp.level);
      this.players.push(mp);
    }

    this.startPrepPhase();
  }

  destroy() {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  private drawFromPool(cost: number): UnitDefId | null {
    const candidates = UNITS_BY_COST[cost] || UNITS_BY_COST[1];
    const weighted: UnitDefId[] = [];
    for (const c of candidates) {
      const count = this.pool.get(c.id) ?? 0;
      for (let i = 0; i < count; i++) weighted.push(c.id);
    }
    if (weighted.length === 0) return candidates[Math.floor(Math.random() * candidates.length)].id;
    const pick = weighted[Math.floor(Math.random() * weighted.length)];
    this.pool.set(pick, Math.max(0, (this.pool.get(pick) ?? 1) - 1));
    return pick;
  }

  private returnToPool(defId: UnitDefId, star: 1 | 2 | 3) {
    const copies = star === 3 ? 9 : star === 2 ? 3 : 1;
    this.pool.set(defId, (this.pool.get(defId) ?? 0) + copies);
  }

  private rollShopFor(level: number): ShopSlot[] {
    const odds = SHOP_ODDS[Math.min(9, Math.max(1, level))];
    const slots: ShopSlot[] = [];
    for (let i = 0; i < 5; i++) {
      const r = Math.random();
      let acc = 0;
      let chosenCost = 1;
      for (let c = 0; c < odds.length; c++) {
        acc += odds[c];
        if (r <= acc) {
          chosenCost = c + 1;
          break;
        }
      }
      const defId = this.drawFromPool(chosenCost);
      slots.push({
        slotIndex: i,
        defId,
        cost: defId ? UNITS[defId].cost : chosenCost,
        purchased: false,
      });
    }
    return slots;
  }

  private roundLabel(): string {
    const stage = Math.floor((this.roundNumber - 1) / 5) + 1;
    const sub = ((this.roundNumber - 1) % 5) + 1;
    return `${stage}-${sub}`;
  }

  private schedule(ms: number, fn: () => void) {
    if (this.timer) clearTimeout(this.timer);
    this.phaseDurationMs = ms;
    this.phaseEndsAt = Date.now() + ms;
    this.timer = setTimeout(fn, ms);
  }

  private startPrepPhase() {
    this.phase = 'prep';
    // Merge any 3-of-a-kind pairs that waited for combat to finish
    for (const p of this.players) {
      if (!p.eliminated) this.tryAutoMerge(p, false);
    }
    // Run bot AI decisions during prep
    for (const p of this.players) {
      if (p.isBot && !p.eliminated) this.runBotPrep(p);
    }
    const prepMs = this.roundNumber === 1 ? 18000 : 16000;
    this.schedule(prepMs, () => this.startCombatPhase());
    this.onUpdate(this);
  }

  private startCombatPhase() {
    this.phase = 'combat';
    this.lastCombats = {};

    const alive = this.players.filter((p) => !p.eliminated);
    if (alive.length <= 1) {
      this.finishMatch();
      return;
    }

    // TFT-style auto-deploy: fill any open board slots from the bench before combat starts!
    for (const p of alive) {
      this.autoFillBoard(p);
    }

    // Shuffle for matchmaking pairings
    const shuffled = [...alive].sort(() => Math.random() - 0.5);
    let maxCombatDurationMs = 7000;

    for (let i = 0; i < shuffled.length; i += 2) {
      const a = shuffled[i];
      const b = shuffled[i + 1] ?? shuffled[0]; // odd player fights a ghost clone
      const isGhost = i + 1 >= shuffled.length;

      const aBoard = a.units.filter((u) => u.location === 'board');
      const bBoard = b.units.filter((u) => u.location === 'board');
      const aTraits = computeActiveTraits(aBoard);
      const bTraits = computeActiveTraits(bBoard);

      const sim = simulateCombat({
        homeOwnerId: a.id,
        homeUnits: aBoard,
        homeTraits: aTraits,
        awayOwnerId: b.id,
        awayUnits: bBoard,
        awayTraits: bTraits,
      });

      const lastT = sim.events.length > 0 ? sim.events[sim.events.length - 1].t : 4000;
      maxCombatDurationMs = Math.max(maxCombatDurationMs, Math.min(20000, lastT + 2200));

      const stageDmg = 2 + Math.floor(this.roundNumber / 3) * 2;
      const dmg = sim.winnerTeam === 'draw' ? 2 : stageDmg + sim.survivorsCount * 2;

      const snapA: MatchCombatSnapshot = {
        homePlayerId: a.id,
        awayPlayerId: b.id,
        awayName: isGhost ? `${b.name} (Eco)` : b.name,
        units: sim.initialUnits,
        events: sim.events,
        winnerTeam: sim.winnerTeam,
        damageDealt: sim.winnerTeam === 'away' ? dmg : 0,
      };
      this.lastCombats[a.id] = snapA;

      if (!isGhost) {
        // Mirror perspective for player B
        const mirroredUnits = sim.initialUnits.map((u) => ({
          ...u,
          team: (u.team === 'home' ? 'away' : 'home') as 'home' | 'away',
          row: 7 - u.row,
          col: BOARD_COLS - 1 - u.col,
        }));
        const mirroredEvents = sim.events.map((e) => ({
          ...e,
          row: e.row !== undefined ? 7 - e.row : undefined,
          col: e.col !== undefined ? BOARD_COLS - 1 - e.col : undefined,
        }));
        this.lastCombats[b.id] = {
          homePlayerId: b.id,
          awayPlayerId: a.id,
          awayName: a.name,
          units: mirroredUnits,
          events: mirroredEvents,
          winnerTeam: sim.winnerTeam === 'draw' ? 'draw' : sim.winnerTeam === 'home' ? 'away' : 'home',
          damageDealt: sim.winnerTeam === 'home' ? dmg : 0,
        };
      }

      // Apply round HP outcomes (deferred to round end visually, stored now)
      if (sim.winnerTeam === 'away') {
        a.hp = Math.max(0, a.hp - dmg);
        a.streak = 0;
        if (!isGhost) b.streak += 1;
      } else if (sim.winnerTeam === 'home') {
        if (!isGhost) {
          b.hp = Math.max(0, b.hp - dmg);
          b.streak = 0;
        }
        a.streak += 1;
      }
    }

    this.schedule(maxCombatDurationMs, () => this.resolveRoundEnd());
    this.onUpdate(this);
  }

  private resolveRoundEnd() {
    const newlyEliminated = this.players.filter((p) => !p.eliminated && p.hp <= 0);
    const remainingCount = this.players.filter((p) => !p.eliminated).length;
    newlyEliminated.sort((a, b) => a.hp - b.hp);
    newlyEliminated.forEach((p, idx) => {
      p.eliminated = true;
      p.placement = remainingCount - idx;
      for (const u of p.units) this.returnToPool(u.defId, u.star);
      p.units = [];
    });

    const stillAlive = this.players.filter((p) => !p.eliminated);
    if (stillAlive.length <= 1) {
      if (stillAlive[0]) stillAlive[0].placement = 1;
      this.finishMatch();
      return;
    }

    // Grant round income + 10% interest (up to 50g => max +5g) + passive XP + shop roll (unless locked!)
    this.roundNumber += 1;
    for (const p of stillAlive) {
      const interest = computeGoldInterest(p.gold);
      const streakBonus = p.streak >= 5 ? 3 : p.streak >= 3 ? 2 : p.streak >= 2 ? 1 : 0;
      p.gold += 5 + interest + streakBonus;
      this.grantXp(p, 2);
      if (!p.shopLocked) {
        p.shop = this.rollShopFor(p.level);
      }
    }

    this.startPrepPhase();
  }

  private async finishMatch() {
    this.phase = 'finished';
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    // Assign placements for any remaining alive players by HP
    const unplaced = this.players.filter((p) => !p.placement).sort((a, b) => b.hp - a.hp);
    unplaced.forEach((p, i) => {
      p.placement = i + 1;
    });

    const sorted = [...this.players].sort((a, b) => (a.placement ?? 8) - (b.placement ?? 8));
    const dbPayload = sorted.map((p) => ({
      userId: p.id,
      name: p.name,
      isBot: p.isBot,
      placement: p.placement ?? 8,
      lpDelta: p.isBot ? 0 : placementToLpDelta(p.placement ?? 8),
    }));

    const updatedRanks = await recordMatchResult({
      matchId: this.id,
      roomCode: this.roomCode,
      results: dbPayload,
    });

    this.results = sorted.map((p) => {
      const lpDelta = p.isBot ? 0 : placementToLpDelta(p.placement ?? 8);
      const next = updatedRanks.get(p.id);
      return {
        playerId: p.id,
        name: p.name,
        isBot: p.isBot,
        placement: p.placement ?? 8,
        lpDelta,
        newTier: next?.rankTier ?? p.rankTier,
        newDivision: next?.rankDivision ?? p.rankDivision,
        newLp: next?.lp ?? p.lp,
      };
    });

    this.onUpdate(this);
    setTimeout(() => this.onFinished(this.id), 30000);
  }

  private grantXp(p: MatchPlayer, amount: number) {
    if (p.level >= 9) return;
    p.xp += amount;
    while (p.level < 9 && p.xp >= (LEVEL_XP_REQ[p.level] ?? 999)) {
      p.xp -= LEVEL_XP_REQ[p.level] ?? 999;
      p.level += 1;
    }
  }

  private tryAutoMerge(p: MatchPlayer, benchOnly = false) {
    let merged = true;
    while (merged) {
      merged = false;
      for (const star of [1, 2] as const) {
        const groups = new Map<UnitDefId, OwnedUnit[]>();
        for (const u of p.units) {
          if (u.star === star && (!benchOnly || u.location === 'bench')) {
            const arr = groups.get(u.defId) ?? [];
            arr.push(u);
            groups.set(u.defId, arr);
          }
        }
        for (const [, list] of groups.entries()) {
          if (list.length >= 3) {
            // Prefer keeping a unit already on the board
            list.sort((a, b) => (a.location === 'board' ? -1 : 1) - (b.location === 'board' ? -1 : 1));
            const keep = list[0];
            const removeIds = new Set([list[1].instanceId, list[2].instanceId]);
            keep.star = (star + 1) as 2 | 3;
            p.units = p.units.filter((u) => !removeIds.has(u.instanceId));
            merged = true;
            break;
          }
        }
        if (merged) break;
      }
    }
  }

  private findFreeBenchIndex(p: MatchPlayer): number {
    const used = new Set(p.units.filter((u) => u.location === 'bench').map((u) => u.benchIndex));
    for (let i = 0; i < BENCH_SIZE; i++) {
      if (!used.has(i)) return i;
    }
    return -1;
  }

  private findFreeBoardSpot(p: MatchPlayer, preferredRow: number): { row: number; col: number } | null {
    const used = new Set(p.units.filter((u) => u.location === 'board').map((u) => `${u.row},${u.col}`));
    const rowOrder = preferredRow === 0 ? [0, 1, 2, 3] : [3, 2, 1, 0];
    const colOrder = [3, 2, 4, 1, 5, 0, 6];
    for (const r of rowOrder) {
      for (const c of colOrder) {
        if (!used.has(`${r},${c}`)) return { row: r, col: c };
      }
    }
    return null;
  }

  // ===================== PLAYER ACTIONS =====================

  buyUnit(playerId: string, slotIndex: number): boolean {
    const p = this.players.find((x) => x.id === playerId);
    if (!p || p.eliminated || this.phase === 'finished') return false;
    const slot = p.shop[slotIndex];
    if (!slot || slot.purchased || !slot.defId) return false;
    if (p.gold < slot.cost) return false;

    const benchIdx = this.findFreeBenchIndex(p);
    const samePool =
      this.phase === 'combat'
        ? p.units.filter((u) => u.defId === slot.defId && u.star === 1 && u.location === 'bench')
        : p.units.filter((u) => u.defId === slot.defId && u.star === 1);
    if (benchIdx === -1 && samePool.length < 2) return false;

    p.gold -= slot.cost;
    slot.purchased = true;
    p.units.push({
      instanceId: `u_${crypto.randomUUID().slice(0, 8)}`,
      defId: slot.defId,
      star: 1,
      location: 'bench',
      benchIndex: benchIdx === -1 ? 0 : benchIdx,
    });
    // During combat only auto-merge copies on bench so active board fighters stay intact
    this.tryAutoMerge(p, this.phase === 'combat');
    this.onUpdate(this);
    return true;
  }

  rerollShop(playerId: string): boolean {
    const p = this.players.find((x) => x.id === playerId);
    if (!p || p.eliminated || this.phase === 'finished' || p.gold < 2) return false;
    p.gold -= 2;
    p.shopLocked = false;
    p.shop = this.rollShopFor(p.level);
    this.onUpdate(this);
    return true;
  }

  toggleShopLock(playerId: string): boolean {
    const p = this.players.find((x) => x.id === playerId);
    if (!p || p.eliminated || this.phase === 'finished') return false;
    p.shopLocked = !p.shopLocked;
    this.onUpdate(this);
    return true;
  }

  buyXp(playerId: string): boolean {
    const p = this.players.find((x) => x.id === playerId);
    if (!p || p.eliminated || this.phase === 'finished' || p.gold < 4 || p.level >= 9) return false;
    p.gold -= 4;
    this.grantXp(p, 4);
    this.onUpdate(this);
    return true;
  }

  sellUnit(playerId: string, instanceId: string): boolean {
    const p = this.players.find((x) => x.id === playerId);
    if (!p || p.eliminated || this.phase === 'finished') return false;
    const idx = p.units.findIndex((u) => u.instanceId === instanceId);
    if (idx === -1) return false;
    const unit = p.units[idx];
    // Cannot sell a unit actively fighting on the board during combat; bench units CAN be sold anytime!
    if (this.phase === 'combat' && unit.location === 'board') return false;
    const def = UNITS[unit.defId];
    p.gold += getUnitSellValue(def.cost, unit.star);
    this.returnToPool(unit.defId, unit.star);
    p.units.splice(idx, 1);
    this.onUpdate(this);
    return true;
  }

  moveUnit(
    playerId: string,
    payload: { instanceId: string; toLocation: 'bench' | 'board'; benchIndex?: number; row?: number; col?: number }
  ): boolean {
    const p = this.players.find((x) => x.id === playerId);
    if (!p || p.eliminated || this.phase === 'finished') return false;

    const unit = p.units.find((u) => u.instanceId === payload.instanceId);
    if (!unit) return false;

    // During combat, allow full bench-to-bench repositioning & swapping, but keep active board locked!
    if (this.phase === 'combat' && (payload.toLocation === 'board' || unit.location === 'board')) {
      return false;
    }

    if (payload.toLocation === 'bench') {
      const targetIdx = payload.benchIndex ?? this.findFreeBenchIndex(p);
      if (targetIdx < 0 || targetIdx >= BENCH_SIZE) return false;
      const occupant = p.units.find((u) => u.location === 'bench' && u.benchIndex === targetIdx && u.instanceId !== unit.instanceId);
      if (occupant) {
        occupant.location = unit.location;
        occupant.benchIndex = unit.benchIndex;
        occupant.row = unit.row;
        occupant.col = unit.col;
      }
      unit.location = 'bench';
      unit.benchIndex = targetIdx;
      unit.row = undefined;
      unit.col = undefined;
      this.onUpdate(this);
      return true;
    }

    const r = payload.row ?? 1;
    const c = payload.col ?? 3;
    if (r < 0 || r >= BOARD_ROWS_PER_PLAYER || c < 0 || c >= BOARD_COLS) return false;

    const occupant = p.units.find((u) => u.location === 'board' && u.row === r && u.col === c && u.instanceId !== unit.instanceId);
    if (occupant) {
      occupant.location = unit.location;
      occupant.benchIndex = unit.benchIndex;
      occupant.row = unit.row;
      occupant.col = unit.col;
    } else if (unit.location !== 'board') {
      const deployedCount = p.units.filter((u) => u.location === 'board').length;
      if (deployedCount >= p.level) return false;
    }

    unit.location = 'board';
    unit.row = r;
    unit.col = c;
    unit.benchIndex = undefined;
    this.onUpdate(this);
    return true;
  }

  // ===================== BOT AI =====================

  private runBotPrep(bot: MatchPlayer) {
    // Level up periodically
    while (bot.gold >= 16 && bot.level < Math.min(8, 3 + Math.floor(this.roundNumber / 2))) {
      bot.gold -= 4;
      this.grantXp(bot, 4);
    }

    // Buy units matching existing origins/classes or high cost
    for (let attempt = 0; attempt < 2; attempt++) {
      const ownedOrigins = new Set(bot.units.map((u) => UNITS[u.defId].origin));
      for (const slot of bot.shop) {
        if (slot.purchased || !slot.defId || bot.gold < slot.cost) continue;
        const def = UNITS[slot.defId];
        const wantsPair = bot.units.some((u) => u.defId === slot.defId);
        const wantsOrigin = ownedOrigins.has(def.origin);
        const boardFull = bot.units.filter((u) => u.location === 'board').length >= bot.level;
        if (!boardFull || wantsPair || wantsOrigin || Math.random() < 0.35) {
          const benchIdx = this.findFreeBenchIndex(bot);
          if (benchIdx === -1 && !wantsPair) continue;
          bot.gold -= slot.cost;
          slot.purchased = true;
          bot.units.push({
            instanceId: `u_${crypto.randomUUID().slice(0, 8)}`,
            defId: slot.defId,
            star: 1,
            location: 'bench',
            benchIndex: benchIdx === -1 ? 0 : benchIdx,
          });
          this.tryAutoMerge(bot);
          ownedOrigins.add(def.origin);
        }
      }
      if (bot.gold >= 12 && attempt === 0) {
        bot.gold -= 2;
        bot.shop = this.rollShopFor(bot.level);
      }
    }

    // Deploy strongest units up to level cap
    this.autoFillBoard(bot);
  }

  private autoFillBoard(p: MatchPlayer) {
    const deployedCount = () => p.units.filter((x) => x.location === 'board').length;
    if (deployedCount() >= p.level) return;
    const bench = p.units
      .filter((u) => u.location === 'bench')
      .sort((a, b) => b.star - a.star || UNITS[b.defId].cost - UNITS[a.defId].cost);
    for (const u of bench) {
      if (deployedCount() >= p.level) break;
      const def = UNITS[u.defId];
      const spot = this.findFreeBoardSpot(p, def.stats.range === 1 ? 0 : 3);
      if (spot) {
        u.location = 'board';
        u.row = spot.row;
        u.col = spot.col;
        u.benchIndex = undefined;
      }
    }
  }

  markPlayerLeft(playerId: string) {
    this.leftPlayerIds.add(playerId);
    const p = this.players.find((x) => x.id === playerId);
    if (p && !p.eliminated && this.phase !== 'finished') {
      const remaining = this.players.filter((x) => !x.eliminated).length;
      p.hp = 0;
      p.eliminated = true;
      p.placement = p.placement ?? remaining;
      for (const u of p.units) this.returnToPool(u.defId, u.star);
      p.units = [];
    }
  }

  // ===================== SNAPSHOTS =====================

  getSnapshotFor(playerId: string): GameSnapshot {
    const publicPlayers: PlayerPublicState[] = this.players.map((p) => {
      const boardUnits = p.units.filter((u) => u.location === 'board');
      const benchUnits = p.units.filter((u) => u.location === 'bench');
      return {
        id: p.id,
        name: p.name,
        avatarUrl: p.avatarUrl,
        isBot: p.isBot,
        hp: p.hp,
        maxHp: p.maxHp,
        gold: p.gold,
        level: p.level,
        xp: p.xp,
        xpToNext: LEVEL_XP_REQ[p.level] ?? 999,
        streak: p.streak,
        eliminated: p.eliminated,
        placement: p.placement,
        boardUnits,
        benchUnits,
        activeTraits: computeActiveTraits(boardUnits),
        rankTier: p.rankTier,
        rankDivision: p.rankDivision,
        lp: p.lp,
      };
    });

    const me = this.players.find((p) => p.id === playerId);
    return {
      matchId: this.id,
      roomCode: this.roomCode,
      roundLabel: this.roundLabel(),
      roundNumber: this.roundNumber,
      phase: this.phase,
      phaseEndsAt: this.phaseEndsAt,
      phaseDurationMs: this.phaseDurationMs,
      players: publicPlayers,
      myShop: me?.shop ?? [],
      myShopLocked: Boolean(me?.shopLocked),
      myCombat: this.phase === 'combat' ? this.lastCombats[playerId] : undefined,
      results: this.results,
    };
  }

  getHumanPlayerIds(): string[] {
    return this.players.filter((p) => !p.isBot && !this.leftPlayerIds.has(p.id)).map((p) => p.id);
  }
}
