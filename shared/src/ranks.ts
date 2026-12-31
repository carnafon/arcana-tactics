import { RankDivision, RankTierId } from './types';

export interface RankTierInfo {
  id: RankTierId;
  name: string;
  color: string;
  icon: string;
  hasDivisions: boolean;
  minScore: number;
}

export const RANK_TIERS: RankTierInfo[] = [
  { id: 'escudero', name: 'Escudero', color: '#b45309', icon: '🥉', hasDivisions: true, minScore: 0 },
  { id: 'aventurero', name: 'Aventurero', color: '#94a3b8', icon: '🥈', hasDivisions: true, minScore: 400 },
  { id: 'caballero', name: 'Caballero', color: '#eab308', icon: '🥇', hasDivisions: true, minScore: 800 },
  { id: 'paladin', name: 'Paladín', color: '#22d3ee', icon: '💠', hasDivisions: true, minScore: 1200 },
  { id: 'archimago', name: 'Archimago', color: '#10b981', icon: '✳️', hasDivisions: true, minScore: 1600 },
  { id: 'senor_guerra', name: 'Señor de la Guerra', color: '#60a5fa', icon: '💎', hasDivisions: true, minScore: 2000 },
  { id: 'gran_campeon', name: 'Gran Campeón', color: '#c084fc', icon: '👑', hasDivisions: false, minScore: 2400 },
  { id: 'soberano_eterno', name: 'Soberano Eterno', color: '#f43f5e', icon: '🌟', hasDivisions: false, minScore: 2800 },
];

const DIVISIONS: RankDivision[] = ['IV', 'III', 'II', 'I'];

export function getTierInfo(tier: RankTierId): RankTierInfo {
  return RANK_TIERS.find((t) => t.id === tier) ?? RANK_TIERS[0];
}

export function formatRank(tier: RankTierId, division: RankDivision, lp: number): string {
  const info = getTierInfo(tier);
  const divStr = info.hasDivisions && division ? ` ${division}` : '';
  return `${info.name}${divStr} · ${lp} PL`;
}

export function placementToLpDelta(placement: number): number {
  const table: Record<number, number> = {
    1: 45,
    2: 32,
    3: 20,
    4: 10,
    5: -8,
    6: -18,
    7: -28,
    8: -38,
  };
  return table[placement] ?? 0;
}

export function scoreFromRank(tier: RankTierId, division: RankDivision, lp: number): number {
  const info = getTierInfo(tier);
  if (!info.hasDivisions) return info.minScore + lp;
  const divIdx = Math.max(0, DIVISIONS.indexOf(division || 'IV'));
  return info.minScore + divIdx * 100 + lp;
}

export function rankFromScore(totalScore: number): {
  rankTier: RankTierId;
  rankDivision: RankDivision;
  lp: number;
} {
  const clamped = Math.max(0, Math.round(totalScore));
  for (let i = RANK_TIERS.length - 1; i >= 0; i--) {
    const tier = RANK_TIERS[i];
    if (clamped >= tier.minScore) {
      const rem = clamped - tier.minScore;
      if (!tier.hasDivisions) {
        return { rankTier: tier.id, rankDivision: '', lp: rem };
      }
      const divIdx = Math.min(3, Math.floor(rem / 100));
      const lp = rem % 100;
      return { rankTier: tier.id, rankDivision: DIVISIONS[divIdx], lp };
    }
  }
  return { rankTier: 'escudero', rankDivision: 'IV', lp: 0 };
}

export function applyLpDelta(
  tier: RankTierId,
  division: RankDivision,
  lp: number,
  delta: number
): { rankTier: RankTierId; rankDivision: RankDivision; lp: number } {
  const current = scoreFromRank(tier, division, lp);
  return rankFromScore(Math.max(0, current + delta));
}
