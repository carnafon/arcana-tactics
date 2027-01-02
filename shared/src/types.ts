export type OriginId = 'castillo' | 'necropolis' | 'bastion' | 'infierno' | 'torre' | 'mazmorra';
export type ClassId = 'guardian' | 'asaltante' | 'mistico' | 'tirador';
export type TraitId = OriginId | ClassId;

export type UnitDefId =
  | 'halberdier'
  | 'skeleton'
  | 'centaur'
  | 'imp'
  | 'gremlin'
  | 'harpy'
  | 'marksman'
  | 'zombie'
  | 'elf'
  | 'cerberus'
  | 'golem'
  | 'beholder'
  | 'griffin'
  | 'vampire'
  | 'treant'
  | 'magog'
  | 'archmage'
  | 'minotaur'
  | 'crusader'
  | 'lich'
  | 'unicorn'
  | 'pit_fiend'
  | 'genie'
  | 'medusa'
  | 'angel'
  | 'ghost_dragon'
  | 'emerald_dragon'
  | 'archdevil'
  | 'titan'
  | 'black_dragon';

export interface UnitStats {
  hp: number;
  attack: number;
  attackSpeed: number; // attacks per second
  armor: number;
  range: number; // in grid tiles (1 = melee)
  manaMax: number;
  startMana: number;
}

export interface UnitDefinition {
  id: UnitDefId;
  name: string;
  cost: 1 | 2 | 3 | 4 | 5;
  origin: OriginId;
  unitClass: ClassId;
  color: string;
  accentColor: string;
  abilityName: string;
  abilityDesc: string;
  abilityType: 'damage' | 'aoe' | 'heal' | 'shield' | 'lifesteal' | 'smite' | 'stun';
  abilityPower: number;
  stats: UnitStats;
  modelFile: string;
}

export interface TraitDefinition {
  id: TraitId;
  name: string;
  kind: 'origin' | 'class';
  color: string;
  icon: string;
  description: string;
  thresholds: {
    count: number;
    label: string;
  }[];
}

export interface OwnedUnit {
  instanceId: string;
  defId: UnitDefId;
  star: 1 | 2 | 3;
  location: 'bench' | 'board';
  benchIndex?: number; // 0..8
  row?: number; // 0..3 (player side: 0 is front line facing enemy, 3 is backline)
  col?: number; // 0..6
}

export interface CombatUnitState {
  instanceId: string;
  defId: UnitDefId;
  star: 1 | 2 | 3;
  team: 'home' | 'away';
  ownerId: string;
  row: number; // 0..7 global board (0..3 away, 4..7 home)
  col: number; // 0..6
  hp: number;
  maxHp: number;
  shield: number;
  mana: number;
  manaMax: number;
  attack: number;
  attackSpeed: number;
  armor: number;
  range: number;
  alive: boolean;
  stunTimer: number;
  attackCooldown: number;
  moveCooldown: number;
  lastTargetId?: string;
}

export type CombatEventType = 'attack' | 'move' | 'spell' | 'heal' | 'death' | 'shield' | 'stun';

export interface CombatEvent {
  t: number; // ms since combat start
  type: CombatEventType;
  actorId: string;
  targetId?: string;
  value?: number;
  row?: number;
  col?: number;
  color?: string;
  label?: string;
}

export interface ShopSlot {
  slotIndex: number;
  defId: UnitDefId | null;
  cost: number;
  purchased: boolean;
}

export interface ActiveTrait {
  id: TraitId;
  count: number;
  tier: number; // 0 = inactive, 1 = bronze/silver (2), 2 = gold (4)
}

export interface PlayerPublicState {
  id: string;
  name: string;
  avatarUrl?: string;
  isBot: boolean;
  hp: number;
  maxHp: number;
  gold: number;
  level: number;
  xp: number;
  xpToNext: number;
  streak: number;
  eliminated: boolean;
  placement?: number;
  boardUnits: OwnedUnit[];
  benchUnits: OwnedUnit[];
  activeTraits: ActiveTrait[];
  rankTier: RankTierId;
  rankDivision: RankDivision;
  lp: number;
}

export type GamePhase = 'prep' | 'combat' | 'round_end' | 'finished';

export interface MatchCombatSnapshot {
  homePlayerId: string;
  awayPlayerId: string;
  awayName: string;
  units: CombatUnitState[];
  events: CombatEvent[];
  winnerTeam?: 'home' | 'away' | 'draw';
  damageDealt?: number;
}

export interface GameSnapshot {
  matchId: string;
  roomCode?: string;
  roundLabel: string;
  roundNumber: number;
  phase: GamePhase;
  phaseEndsAt: number; // epoch ms
  phaseDurationMs: number;
  players: PlayerPublicState[];
  myShop: ShopSlot[];
  myShopLocked: boolean;
  myCombat?: MatchCombatSnapshot;
  combats?: Record<string, MatchCombatSnapshot>;
  results?: {
    playerId: string;
    name: string;
    isBot: boolean;
    placement: number;
    lpDelta: number;
    newTier: RankTierId;
    newDivision: RankDivision;
    newLp: number;
  }[];
}

export type RankTierId =
  | 'escudero'
  | 'aventurero'
  | 'caballero'
  | 'paladin'
  | 'archimago'
  | 'senor_guerra'
  | 'gran_campeon'
  | 'soberano_eterno';

export type RankDivision = 'IV' | 'III' | 'II' | 'I' | '';

export interface UserProfile {
  id: string;
  email?: string;
  name: string;
  avatarUrl?: string;
  isGuest: boolean;
  rankTier: RankTierId;
  rankDivision: RankDivision;
  lp: number;
  wins: number;
  matchesPlayed: number;
  top4: number;
}

export interface RoomSeat {
  seatIndex: number;
  playerId: string | null;
  name: string | null;
  avatarUrl?: string;
  isHost: boolean;
  isBot: boolean;
  rankTier?: RankTierId;
  rankDivision?: RankDivision;
}

export interface RoomState {
  code: string;
  hostId: string;
  isPrivate: boolean;
  autoFillBots: boolean;
  seats: RoomSeat[];
  status: 'waiting' | 'starting' | 'in_game';
}

export interface QueueStatus {
  inQueue: boolean;
  playersFound: number;
  maxPlayers: number;
  secondsRemaining: number; // counts down from 60 to 0
  totalWaitSeconds: number;
}
