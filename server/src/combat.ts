import {
  ActiveTrait,
  BOARD_COLS,
  BOARD_ROWS_TOTAL,
  CombatEvent,
  CombatUnitState,
  getStarMultiplier,
  OwnedUnit,
  TraitId,
  UNITS,
} from '../../shared/src';

export function computeActiveTraits(boardUnits: OwnedUnit[]): ActiveTrait[] {
  const uniqueDefs = new Set(boardUnits.map((u) => u.defId));
  const counts = new Map<TraitId, number>();

  for (const defId of uniqueDefs) {
    const def = UNITS[defId];
    if (!def) continue;
    counts.set(def.origin, (counts.get(def.origin) ?? 0) + 1);
    counts.set(def.unitClass, (counts.get(def.unitClass) ?? 0) + 1);
  }

  const traits: ActiveTrait[] = [];
  for (const [id, count] of counts.entries()) {
    const isClass = id === 'guardian' || id === 'asaltante' || id === 'mistico' || id === 'tirador';
    const tier = isClass && count >= 6 ? 3 : count >= 4 ? 2 : count >= 2 ? 1 : 0;
    traits.push({ id, count, tier });
  }
  traits.sort((a, b) => b.tier - a.tier || b.count - a.count || a.id.localeCompare(b.id));
  return traits;
}

function getTraitTier(traits: ActiveTrait[], id: TraitId): number {
  return traits.find((t) => t.id === id)?.tier ?? 0;
}

function spawnTeamUnits(
  units: OwnedUnit[],
  traits: ActiveTrait[],
  team: 'home' | 'away',
  ownerId: string
): {
  spawned: CombatUnitState[];
  lifesteal: number;
  spellPower: number;
  critBonus: number;
  bastionRegen: number;
  armorPen: number;
} {
  const castillo = getTraitTier(traits, 'castillo');
  const necropolis = getTraitTier(traits, 'necropolis');
  const bastion = getTraitTier(traits, 'bastion');
  const infierno = getTraitTier(traits, 'infierno');
  const torre = getTraitTier(traits, 'torre');
  const mazmorra = getTraitTier(traits, 'mazmorra');
  const guardian = getTraitTier(traits, 'guardian');
  const asaltante = getTraitTier(traits, 'asaltante');
  const mistico = getTraitTier(traits, 'mistico');
  const tirador = getTraitTier(traits, 'tirador');

  const shieldAll = castillo === 2 ? 380 : castillo === 1 ? 160 : 0;
  const armorAll = (castillo === 2 ? 15 : 0) + (torre === 2 ? 45 : torre === 1 ? 20 : 0);
  const lifesteal = necropolis === 2 ? 0.45 : necropolis === 1 ? 0.22 : 0;
  const armorPen = mazmorra === 2 ? 0.55 : mazmorra === 1 ? 0.25 : 0;
  const atkMult =
    1 +
    (necropolis === 2 ? 0.2 : 0) +
    (infierno === 2 ? 0.55 : infierno === 1 ? 0.25 : 0) +
    (mazmorra === 2 ? 0.42 : mazmorra === 1 ? 0.18 : 0) +
    (tirador === 3 ? 0.6 : tirador === 2 ? 0.3 : tirador === 1 ? 0.1 : 0);
  const aspdMult =
    1 +
    (infierno === 2 ? 0.25 : 0) +
    (asaltante === 3 ? 1.05 : asaltante === 2 ? 0.6 : asaltante === 1 ? 0.25 : 0);
  const hpMult = bastion === 2 ? 1.2 : 1;
  const bastionRegen = bastion === 2 ? 110 : bastion === 1 ? 45 : 0;
  const spellPower =
    1 +
    (torre === 2 ? 0.25 : 0) +
    (mistico === 3 ? 1.45 : mistico === 2 ? 0.85 : mistico === 1 ? 0.35 : 0);
  const startManaBonus =
    (torre === 2 ? 35 : torre === 1 ? 15 : 0) +
    (mistico === 3 ? 70 : mistico === 2 ? 45 : mistico === 1 ? 20 : 0);
  const critBonus = tirador === 3 ? 0.8 : tirador === 2 ? 0.45 : tirador === 1 ? 0.2 : 0;

  const spawned: CombatUnitState[] = [];
  for (const u of units) {
    const def = UNITS[u.defId];
    if (!def) continue;
    const mult = getStarMultiplier(u.star);
    const localRow = u.row ?? 0; // 0 = front, 3 = back
    const localCol = u.col ?? 0;
    // Home side uses global rows 4..7 (front row 4), away side uses 3..0 (front row 3)
    const row = team === 'home' ? 4 + localRow : 3 - localRow;
    const col = team === 'home' ? localCol : BOARD_COLS - 1 - localCol;

    const isGuardian = def.unitClass === 'guardian';
    const extraHp = isGuardian ? (guardian === 3 ? 850 : guardian === 2 ? 450 : guardian === 1 ? 180 : 0) : 0;
    const extraArmor = isGuardian ? (guardian === 3 ? 125 : guardian === 2 ? 70 : guardian === 1 ? 30 : 0) : 0;

    const maxHp = Math.round((def.stats.hp * mult.hp + extraHp) * hpMult);
    spawned.push({
      instanceId: `${team}_${u.instanceId}`,
      defId: u.defId,
      star: u.star,
      team,
      ownerId,
      row,
      col,
      hp: maxHp,
      maxHp,
      shield: shieldAll,
      mana: Math.min(def.stats.manaMax, def.stats.startMana + startManaBonus),
      manaMax: def.stats.manaMax,
      attack: Math.round(def.stats.attack * mult.atk * atkMult),
      attackSpeed: Number((def.stats.attackSpeed * aspdMult).toFixed(2)),
      armor: def.stats.armor + armorAll + extraArmor,
      range: def.stats.range,
      alive: true,
      stunTimer: 0,
      attackCooldown: 0.2 + Math.random() * 0.25,
      moveCooldown: 0.15,
    });
  }

  return { spawned, lifesteal, spellPower, critBonus, bastionRegen, armorPen };
}

function gridDist(a: CombatUnitState, b: CombatUnitState): number {
  return Math.max(Math.abs(a.row - b.row), Math.abs(a.col - b.col));
}

function applyDamage(target: CombatUnitState, rawDmg: number, armorPen = 0): number {
  const effArmor = Math.max(0, target.armor * (1 - armorPen));
  const mitigation = 100 / (100 + effArmor);
  let dmg = Math.max(8, Math.round(rawDmg * mitigation));
  if (target.shield > 0) {
    const absorbed = Math.min(target.shield, dmg);
    target.shield -= absorbed;
    dmg -= absorbed;
  }
  target.hp = Math.max(0, target.hp - dmg);
  return dmg;
}

export function simulateCombat(params: {
  homeOwnerId: string;
  homeUnits: OwnedUnit[];
  homeTraits: ActiveTrait[];
  awayOwnerId: string;
  awayUnits: OwnedUnit[];
  awayTraits: ActiveTrait[];
}): {
  initialUnits: CombatUnitState[];
  events: CombatEvent[];
  winnerTeam: 'home' | 'away' | 'draw';
  survivorsCount: number;
} {
  const homeTeam = spawnTeamUnits(params.homeUnits, params.homeTraits, 'home', params.homeOwnerId);
  const awayTeam = spawnTeamUnits(params.awayUnits, params.awayTraits, 'away', params.awayOwnerId);
  const allUnits = [...homeTeam.spawned, ...awayTeam.spawned];
  const initialUnits = allUnits.map((u) => ({ ...u }));
  const events: CombatEvent[] = [];

  const dt = 0.1; // 100ms tick
  const maxTime = 26.0; // 26s combat cap
  let t = 0;

  while (t < maxTime) {
    const homeAlive = allUnits.filter((u) => u.team === 'home' && u.alive);
    const awayAlive = allUnits.filter((u) => u.team === 'away' && u.alive);
    if (homeAlive.length === 0 || awayAlive.length === 0) break;

    const tMs = Math.round(t * 1000);

    // Bastion periodic regeneration (every 1s)
    if (tMs % 1000 === 0 && tMs > 0) {
      for (const u of homeAlive) {
        if (homeTeam.bastionRegen > 0 && u.hp < u.maxHp) {
          u.hp = Math.min(u.maxHp, u.hp + homeTeam.bastionRegen);
          events.push({ t: tMs, type: 'heal', actorId: u.instanceId, targetId: u.instanceId, value: homeTeam.bastionRegen });
        }
      }
      for (const u of awayAlive) {
        if (awayTeam.bastionRegen > 0 && u.hp < u.maxHp) {
          u.hp = Math.min(u.maxHp, u.hp + awayTeam.bastionRegen);
          events.push({ t: tMs, type: 'heal', actorId: u.instanceId, targetId: u.instanceId, value: awayTeam.bastionRegen });
        }
      }
    }

    for (const u of allUnits) {
      if (!u.alive) continue;
      if (u.stunTimer > 0) {
        u.stunTimer = Math.max(0, u.stunTimer - dt);
        continue;
      }

      const enemies = u.team === 'home' ? awayAlive.filter((e) => e.alive) : homeAlive.filter((e) => e.alive);
      if (enemies.length === 0) break;

      const allies = u.team === 'home' ? homeAlive.filter((a) => a.alive) : awayAlive.filter((a) => a.alive);
      const teamBuffs = u.team === 'home' ? homeTeam : awayTeam;

      // Nearest enemy
      let target = enemies[0];
      let bestDist = gridDist(u, target);
      for (let i = 1; i < enemies.length; i++) {
        const d = gridDist(u, enemies[i]);
        if (d < bestDist) {
          bestDist = d;
          target = enemies[i];
        }
      }

      if (bestDist <= u.range) {
        u.attackCooldown -= dt;
        if (u.attackCooldown <= 0) {
          u.attackCooldown = 1 / Math.max(0.3, u.attackSpeed);
          const def = UNITS[u.defId];
          const mult = getStarMultiplier(u.star);

          if (u.mana >= u.manaMax) {
            u.mana = 0;
            const power = Math.round(def.abilityPower * mult.ability * teamBuffs.spellPower);
            events.push({
              t: tMs,
              type: 'spell',
              actorId: u.instanceId,
              targetId: target.instanceId,
              value: power,
              color: def.accentColor,
              label: def.abilityName,
            });

            if (def.abilityType === 'shield') {
              u.shield += power;
              events.push({ t: tMs, type: 'shield', actorId: u.instanceId, targetId: u.instanceId, value: power });
              applyDamage(target, u.attack, teamBuffs.armorPen);
            } else if (def.abilityType === 'heal') {
              const lowest = [...allies].sort((a, b) => a.hp / a.maxHp - b.hp / b.maxHp)[0];
              if (lowest) {
                lowest.hp = Math.min(lowest.maxHp, lowest.hp + power);
                events.push({ t: tMs, type: 'heal', actorId: u.instanceId, targetId: lowest.instanceId, value: power });
              }
              applyDamage(target, Math.round(power * 0.55), teamBuffs.armorPen);
            } else if (def.abilityType === 'aoe') {
              const nearby = enemies.filter((e) => gridDist(e, target) <= 1).slice(0, 3);
              for (const e of nearby) {
                applyDamage(e, power, teamBuffs.armorPen);
                if (e.hp <= 0 && e.alive) {
                  e.alive = false;
                  events.push({ t: tMs, type: 'death', actorId: e.instanceId });
                }
              }
            } else if (def.abilityType === 'lifesteal') {
              const dealt = applyDamage(target, power, teamBuffs.armorPen);
              const healed = Math.round(dealt * 0.7);
              u.hp = Math.min(u.maxHp, u.hp + healed);
              events.push({ t: tMs, type: 'heal', actorId: u.instanceId, targetId: u.instanceId, value: healed });
            } else if (def.abilityType === 'stun') {
              applyDamage(target, power, teamBuffs.armorPen);
              target.stunTimer = 1.4;
              events.push({ t: tMs, type: 'stun', actorId: u.instanceId, targetId: target.instanceId, value: 1400 });
            } else {
              applyDamage(target, power, teamBuffs.armorPen);
            }
          } else {
            const isCrit = Math.random() < (def.unitClass === 'tirador' ? 0.35 : 0.15);
            const raw = isCrit ? Math.round(u.attack * (1.5 + teamBuffs.critBonus)) : u.attack;
            const dealt = applyDamage(target, raw, teamBuffs.armorPen);
            u.mana = Math.min(u.manaMax, u.mana + 12);
            target.mana = Math.min(target.manaMax, target.mana + 6);
            events.push({
              t: tMs,
              type: 'attack',
              actorId: u.instanceId,
              targetId: target.instanceId,
              value: dealt,
            });
            if (teamBuffs.lifesteal > 0) {
              const heal = Math.round(dealt * teamBuffs.lifesteal);
              u.hp = Math.min(u.maxHp, u.hp + heal);
            }
          }

          if (target.hp <= 0 && target.alive) {
            target.alive = false;
            events.push({ t: tMs, type: 'death', actorId: target.instanceId });
          }
        }
      } else {
        u.moveCooldown -= dt;
        if (u.moveCooldown <= 0) {
          u.moveCooldown = 0.45;
          const dr = Math.sign(target.row - u.row);
          const dc = Math.sign(target.col - u.col);
          const candidates: Array<[number, number]> = [
            [u.row + dr, u.col + dc],
            [u.row + dr, u.col],
            [u.row, u.col + dc],
          ];
          const occupied = new Set(allUnits.filter((x) => x.alive && x !== u).map((x) => `${x.row},${x.col}`));
          for (const [nr, nc] of candidates) {
            if (nr >= 0 && nr < BOARD_ROWS_TOTAL && nc >= 0 && nc < BOARD_COLS && !occupied.has(`${nr},${nc}`)) {
              u.row = nr;
              u.col = nc;
              events.push({ t: tMs, type: 'move', actorId: u.instanceId, row: nr, col: nc });
              break;
            }
          }
        }
      }
    }

    t += dt;
  }

  const homeLeft = allUnits.filter((u) => u.team === 'home' && u.alive).length;
  const awayLeft = allUnits.filter((u) => u.team === 'away' && u.alive).length;
  let winnerTeam: 'home' | 'away' | 'draw' = 'draw';
  let survivorsCount = 0;
  if (homeLeft > awayLeft) {
    winnerTeam = 'home';
    survivorsCount = homeLeft;
  } else if (awayLeft > homeLeft) {
    winnerTeam = 'away';
    survivorsCount = awayLeft;
  }

  return { initialUnits, events, winnerTeam, survivorsCount };
}
