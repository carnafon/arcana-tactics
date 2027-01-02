import React, { useEffect, useMemo, useRef, useState } from 'react';
import { io, Socket } from 'socket.io-client';
import {
  computeGoldInterest,
  formatRank,
  GameSnapshot,
  getStarMultiplier,
  getTierInfo,
  getUnitSellValue,
  MATCHMAKING_WAIT_SECONDS,
  OwnedUnit,
  QueueStatus,
  RANK_TIERS,
  RoomState,
  SHOP_ODDS,
  TraitId,
  TRAITS,
  UNIT_LIST,
  UNITS,
  UserProfile,
} from '../../shared/src';
import { BattleBoard3D, InspectedUnitInfo } from './BattleBoard3D';

declare global {
  interface Window {
    google?: any;
  }
}

const TOKEN_KEY = 'arcana_token';
const COST_COLORS = ['#94a3b8', '#4ade80', '#60a5fa', '#c084fc', '#fbbf24'];

type MenuTab = 'play' | 'leaderboard' | 'codex' | 'ranks';

export default function App() {
  const [token, setToken] = useState<string | null>(() => localStorage.getItem(TOKEN_KEY));
  const [user, setUser] = useState<UserProfile | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [guestName, setGuestName] = useState('');
  const [googleClientId, setGoogleClientId] = useState<string | null>(null);
  const [dbMode, setDbMode] = useState<string>('memory');
  const [authError, setAuthError] = useState('');

  const [tab, setTab] = useState<MenuTab>('play');
  const [leaderboard, setLeaderboard] = useState<UserProfile[]>([]);
  const [roomInput, setRoomInput] = useState('');
  const [room, setRoom] = useState<RoomState | null>(null);
  const [roomError, setRoomError] = useState('');
  const [toast, setToast] = useState('');

  const [queueStatus, setQueueStatus] = useState<QueueStatus>({
    inQueue: false,
    playersFound: 0,
    maxPlayers: 8,
    secondsRemaining: MATCHMAKING_WAIT_SECONDS,
    totalWaitSeconds: MATCHMAKING_WAIT_SECONDS,
  });

  const [game, setGame] = useState<GameSnapshot | null>(null);
  const [scoutId, setScoutId] = useState<string | null>(null);
  const [selectedUnitId, setSelectedUnitId] = useState<string | null>(null);
  const [inspectedUnit, setInspectedUnit] = useState<InspectedUnitInfo | null>(null);
  const [hoveredTrait, setHoveredTrait] = useState<TraitId | null>(null);
  const [dragUnit, setDragUnit] = useState<OwnedUnit | null>(null);
  const [isOverSell, setIsOverSell] = useState(false);
  const [nowMs, setNowMs] = useState(Date.now());
  const [installPrompt, setInstallPrompt] = useState<any>(null);

  const socketRef = useRef<Socket | null>(null);
  const googleBtnRef = useRef<HTMLDivElement>(null);
  // Strict client-side guard: ignore any stale game:state from an exited or previous match!
  const activeMatchIdRef = useRef<string | null>(null);

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((t) => (t === msg ? '' : t)), 2800);
  };

  useEffect(() => {
    const handler = (e: any) => {
      e.preventDefault();
      setInstallPrompt(e);
    };
    window.addEventListener('beforeinstallprompt', handler);
    return () => window.removeEventListener('beforeinstallprompt', handler);
  }, []);

  useEffect(() => {
    fetch('/api/config')
      .then((r) => r.json())
      .then((d) => {
        setGoogleClientId(d.googleClientId || null);
        setDbMode(d.dbMode || 'memory');
      })
      .catch(() => {});

    const saved = localStorage.getItem(TOKEN_KEY);
    if (!saved) {
      setAuthLoading(false);
      return;
    }
    fetch('/api/auth/me', { headers: { Authorization: `Bearer ${saved}` } })
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((d) => {
        setUser(d.user);
        setToken(saved);
      })
      .catch(() => {
        localStorage.removeItem(TOKEN_KEY);
        setToken(null);
        setUser(null);
      })
      .finally(() => setAuthLoading(false));
  }, []);

  useEffect(() => {
    if (user || !googleClientId || !googleBtnRef.current) return;
    const initGsi = () => {
      if (!window.google?.accounts?.id || !googleBtnRef.current) return;
      window.google.accounts.id.initialize({
        client_id: googleClientId,
        callback: async (resp: any) => {
          setAuthError('');
          try {
            const r = await fetch('/api/auth/google', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ credential: resp.credential }),
            });
            const data = await r.json();
            if (!r.ok) throw new Error(data.error || 'Error con Google');
            localStorage.setItem(TOKEN_KEY, data.token);
            setToken(data.token);
            setUser(data.user);
          } catch (err: any) {
            setAuthError(err.message);
          }
        },
      });
      window.google.accounts.id.renderButton(googleBtnRef.current, {
        theme: 'filled_black',
        size: 'large',
        shape: 'pill',
        text: 'signin_with',
        locale: 'es',
      });
    };
    const timer = setInterval(() => {
      if (window.google?.accounts?.id) {
        initGsi();
        clearInterval(timer);
      }
    }, 300);
    return () => clearInterval(timer);
  }, [user, googleClientId]);

  useEffect(() => {
    if (!token || !user) return;
    const sock = io({ auth: { token } });
    socketRef.current = sock;

    sock.on('queue:status', (status: QueueStatus) => setQueueStatus(status));
    sock.on('room:state', (r: RoomState) => {
      setRoom(r);
      setRoomError('');
    });
    sock.on('room:left', () => setRoom(null));
    sock.on('room:error', (msg: string) => {
      setRoomError(msg);
      showToast(msg);
    });
    sock.on('match:started', (data: { matchId: string }) => {
      activeMatchIdRef.current = data?.matchId || null;
      setRoom(null);
      setQueueStatus((q) => ({ ...q, inQueue: false }));
      setScoutId(null);
      setSelectedUnitId(null);
      setDragUnit(null);
      setIsOverSell(false);
    });
    sock.on('game:state', (snap: GameSnapshot) => {
      // Never yank the player back into a match they left or mix two matches!
      if (!activeMatchIdRef.current || snap.matchId !== activeMatchIdRef.current) return;
      setGame(snap);
      if (snap.phase === 'finished') {
        const meRes = snap.results?.find((x) => x.playerId === user.id);
        if (meRes) {
          setUser((prev) =>
            prev
              ? {
                  ...prev,
                  rankTier: meRes.newTier,
                  rankDivision: meRes.newDivision,
                  lp: meRes.newLp,
                  matchesPlayed: prev.matchesPlayed + 1,
                  wins: prev.wins + (meRes.placement === 1 ? 1 : 0),
                  top4: prev.top4 + (meRes.placement <= 4 ? 1 : 0),
                }
              : prev
          );
        }
      }
    });

    const params = new URLSearchParams(window.location.search);
    const inviteCode = params.get('room');
    if (inviteCode) {
      sock.emit('room:join', inviteCode);
      window.history.replaceState({}, '', window.location.pathname);
    }

    return () => {
      sock.disconnect();
      socketRef.current = null;
    };
  }, [token, user?.id]);

  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 250);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    if (tab === 'leaderboard') {
      fetch('/api/leaderboard')
        .then((r) => r.json())
        .then((d) => setLeaderboard(d.players || []))
        .catch(() => {});
    }
  }, [tab]);

  useEffect(() => {
    if (!game || game.phase === 'finished') return;
    const onKey = (e: KeyboardEvent) => {
      const k = e.key.toLowerCase();
      if (k === 'd') socketRef.current?.emit('game:reroll');
      else if (k === 'f') socketRef.current?.emit('game:buyXp');
      else if (k === 'l') socketRef.current?.emit('game:toggleLock');
      else if (k === 'e' && selectedUnitId) {
        socketRef.current?.emit('game:sell', selectedUnitId);
        setSelectedUnitId(null);
        setInspectedUnit(null);
      } else if (k === 'escape') {
        setSelectedUnitId(null);
        setInspectedUnit(null);
        setHoveredTrait(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [game, selectedUnitId]);

  const handleGuestLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError('');
    try {
      const r = await fetch('/api/auth/guest', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: guestName.trim() || 'Invocador' }),
      });
      const data = await r.json();
      if (!r.ok) throw new Error(data.error || 'Error');
      localStorage.setItem(TOKEN_KEY, data.token);
      setToken(data.token);
      setUser(data.user);
    } catch (err: any) {
      setAuthError(err.message);
    }
  };

  const handleLogout = () => {
    activeMatchIdRef.current = null;
    localStorage.removeItem(TOKEN_KEY);
    setToken(null);
    setUser(null);
    setGame(null);
    setRoom(null);
    socketRef.current?.disconnect();
  };

  const copyInviteLink = (code: string) => {
    navigator.clipboard?.writeText(`${window.location.origin}?room=${code}`);
    showToast(`Enlace copiado: ?room=${code}`);
  };

  const me = useMemo(() => game?.players.find((p) => p.id === user?.id), [game, user?.id]);
  const viewedPlayer = useMemo(() => {
    if (!game) return undefined;
    return scoutId ? game.players.find((p) => p.id === scoutId) ?? me : me;
  }, [game, scoutId, me]);

  // Keep inspected owned unit synced if it upgrades stars or gets sold/merged
  useEffect(() => {
    if (!inspectedUnit || !me || inspectedUnit.location === 'combat') return;
    const live =
      me.boardUnits.find((u) => u.instanceId === inspectedUnit.instanceId) ||
      me.benchUnits.find((u) => u.instanceId === inspectedUnit.instanceId);
    if (!live) {
      setInspectedUnit(null);
    } else if (live.star !== inspectedUnit.star || live.location !== inspectedUnit.location) {
      setInspectedUnit({
        ...inspectedUnit,
        star: live.star,
        location: live.location,
        canSell: live.location === 'bench' || game?.phase === 'prep',
      });
    }
  }, [me, game?.phase, inspectedUnit]);

  const leaveMatchToMenu = () => {
    activeMatchIdRef.current = null;
    socketRef.current?.emit('game:leave');
    setGame(null);
    setScoutId(null);
    setSelectedUnitId(null);
    setInspectedUnit(null);
    setHoveredTrait(null);
    setDragUnit(null);
    setIsOverSell(false);
  };

  if (authLoading) {
    return (
      <div className="screen-scroll" style={{ justifyContent: 'center' }}>
        <div className="font-display" style={{ fontSize: 24, color: 'var(--gold)' }}>
          Cargando Arcana Tactics...
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <div className="screen-scroll" style={{ justifyContent: 'center' }}>
        <div className="panel panel-gold" style={{ width: '100%', maxWidth: 440, padding: 30, textAlign: 'center' }}>
          <div style={{ fontSize: 44, marginBottom: 4 }}>⚔️</div>
          <h1 className="brand-title">ARCANA TACTICS</h1>
          <p style={{ color: 'var(--text-muted)', fontSize: 14, marginTop: 8, marginBottom: 22 }}>
            Battle Chess 3D online de 8 jugadores con criaturas de fantasía, sinergias y rangos competitivos.
          </p>
          {googleClientId && (
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12, marginBottom: 20 }}>
              <div ref={googleBtnRef} />
              <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>— o entra al instante como invitado —</div>
            </div>
          )}
          <form onSubmit={handleGuestLogin} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <input
              className="input"
              placeholder="Tu nombre de invocador..."
              maxLength={22}
              value={guestName}
              onChange={(e) => setGuestName(e.target.value)}
            />
            <button type="submit" className="btn btn-primary" style={{ width: '100%', padding: 13 }}>
              Entrar al Reino
            </button>
          </form>
          {authError && <p style={{ color: 'var(--danger)', fontSize: 13, marginTop: 12 }}>{authError}</p>}
        </div>
      </div>
    );
  }

  // ===================== IN-GAME SCREEN =====================
  if (game && me && viewedPlayer) {
    const secsLeft = Math.max(0, Math.ceil((game.phaseEndsAt - nowMs) / 1000));
    const isScouting = scoutId !== null && scoutId !== user.id;
    const sortedPlayers = [...game.players].sort((a, b) => {
      if (a.eliminated !== b.eliminated) return a.eliminated ? 1 : -1;
      return b.hp - a.hp;
    });
    const xpPct = me.level >= 9 ? 100 : Math.min(100, (me.xp / Math.max(1, me.xpToNext)) * 100);
    const odds = SHOP_ODDS[Math.min(9, Math.max(1, me.level))];
    const ownedOnBoardDefs = new Set(viewedPlayer.boardUnits.map((u) => u.defId));

    return (
      <div className="game-root">
        <BattleBoard3D
          phase={game.phase}
          boardUnits={viewedPlayer.boardUnits}
          benchUnits={viewedPlayer.benchUnits}
          combat={isScouting ? undefined : game.myCombat}
          scouting={isScouting}
          selectedUnitId={selectedUnitId}
          onSelectUnit={setSelectedUnitId}
          onMoveUnit={(payload) => socketRef.current?.emit('game:move', payload)}
          onSellUnit={(id) => socketRef.current?.emit('game:sell', id)}
          onDragSellState={(u, over) => {
            setDragUnit(u);
            setIsOverSell(over);
          }}
          onInspectUnit={setInspectedUnit}
        />

        {/* Top Round Bar */}
        <div className="hud-top panel panel-gold">
          <span className="font-display" style={{ fontWeight: 700, color: 'var(--gold-bright)' }}>
            Ronda {game.roundLabel}
          </span>
          <span
            style={{
              padding: '3px 10px',
              borderRadius: 99,
              fontSize: 12,
              fontWeight: 700,
              background: game.phase === 'combat' ? 'rgba(239,68,68,0.22)' : 'rgba(56,189,248,0.2)',
              color: game.phase === 'combat' ? '#fca5a5' : '#bae6fd',
            }}
          >
            {game.phase === 'combat'
              ? `Combate vs ${game.myCombat?.awayName || '...'}`
              : game.phase === 'finished'
              ? 'Finalizada'
              : 'Preparación'}
          </span>
          <span style={{ fontWeight: 700, fontSize: 15, minWidth: 32, textAlign: 'center' }}>{secsLeft}s</span>
          <button className="btn btn-ghost" style={{ padding: '4px 10px', fontSize: 12 }} onClick={leaveMatchToMenu}>
            Salir
          </button>
        </div>

        {/* Left Synergies with RICH HOVER/TAP TOOLTIP */}
        <div className="hud-left" onMouseLeave={() => setHoveredTrait(null)}>
          {viewedPlayer.activeTraits.length === 0 ? (
            <div className="trait-chip" style={{ color: 'var(--text-muted)' }}>
              Sin sinergias aún
            </div>
          ) : (
            viewedPlayer.activeTraits.map((tr) => {
              const info = TRAITS[tr.id];
              const members = UNIT_LIST.filter((u) => u.origin === tr.id || u.unitClass === tr.id);
              const isOpen = hoveredTrait === tr.id;
              return (
                <div
                  key={tr.id}
                  className="trait-chip-wrap"
                  onMouseEnter={() => setHoveredTrait(tr.id)}
                  onClick={() => setHoveredTrait((cur) => (cur === tr.id ? null : tr.id))}
                >
                  <div className={`trait-chip tier-${tr.tier}`}>
                    <span style={{ fontSize: 16 }}>{info.icon}</span>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontWeight: 700, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                        {info.name}
                      </div>
                      <div style={{ fontSize: 10, color: tr.tier >= 2 ? 'var(--gold-bright)' : 'var(--parchment-muted)' }}>
                        {tr.count} / {info.thresholds.map((t) => t.count).join(' / ')}
                      </div>
                    </div>
                  </div>

                  {isOpen && (
                    <div className="trait-tooltip">
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <span style={{ fontWeight: 800, color: info.color, fontSize: 14 }}>
                          {info.icon} {info.name}
                        </span>
                        <span style={{ fontSize: 11, color: 'var(--parchment-muted)' }}>
                          {info.kind === 'origin' ? 'Origen' : 'Clase'} · {tr.count}/{info.thresholds[info.thresholds.length - 1].count}
                        </span>
                      </div>
                      <p style={{ fontSize: 12, color: '#cbd5e1', margin: '6px 0 8px' }}>{info.description}</p>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                        {info.thresholds.map((th) => {
                          const active = tr.count >= th.count;
                          return (
                            <div
                              key={th.count}
                              style={{
                                fontSize: 12,
                                color: active ? 'var(--gold-bright)' : 'var(--text-muted)',
                                fontWeight: active ? 700 : 400,
                              }}
                            >
                              ({th.count}) {th.label}
                            </div>
                          );
                        })}
                      </div>
                      <div className="tooltip-units">
                        {members.map((m) => (
                          <div key={m.id} className={`tooltip-unit ${ownedOnBoardDefs.has(m.id) ? 'owned' : ''}`}>
                            <img src={`/portraits/${m.id}.png`} alt={m.name} />
                            <div style={{ minWidth: 0 }}>
                              <div style={{ fontSize: 11, fontWeight: 700, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                {m.name}
                              </div>
                              <div style={{ fontSize: 10, color: COST_COLORS[m.cost - 1] }}>{m.cost}g</div>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>

        {/* Right 8-Player Standings */}
        <div className="hud-right">
          {sortedPlayers.map((p) => (
            <div
              key={p.id}
              className={`player-row ${p.id === user.id ? 'me' : ''} ${scoutId === p.id ? 'scouting' : ''} ${
                p.eliminated ? 'eliminated' : ''
              }`}
              onClick={() => setScoutId(p.id === user.id ? null : p.id)}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 6 }}>
                <span style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', fontWeight: 600 }}>
                  {p.name}
                </span>
                <span style={{ fontWeight: 700, color: p.hp > 40 ? '#86efac' : '#fca5a5' }}>{p.hp}</span>
              </div>
              <div className="hp-bar-track">
                <div className="hp-bar-fill" style={{ width: `${Math.max(0, p.hp)}%` }} />
              </div>
            </div>
          ))}
        </div>

        {/* Creature Ability & Stats Inspector Panel (opens whenever you click any creature!) */}
        {inspectedUnit && !dragUnit && (() => {
          const def = UNITS[inspectedUnit.defId];
          if (!def) return null;
          const mult = getStarMultiplier(inspectedUnit.star);
          const maxHp = inspectedUnit.liveMaxHp ?? Math.round(def.stats.hp * mult.hp);
          const curHp = inspectedUnit.liveHp ?? maxHp;
          const atk = inspectedUnit.liveAttack ?? Math.round(def.stats.attack * mult.atk);
          const aspd = inspectedUnit.liveAttackSpeed ?? def.stats.attackSpeed;
          const armor = inspectedUnit.liveArmor ?? def.stats.armor;
          const range = inspectedUnit.liveRange ?? def.stats.range;
          const manaMax = inspectedUnit.liveManaMax ?? def.stats.manaMax;
          const curMana = inspectedUnit.liveMana ?? def.stats.startMana;
          const abPower = Math.round(def.abilityPower * mult.ability);
          const sellVal = getUnitSellValue(def.cost, inspectedUnit.star);

          return (
            <div className="unit-inspector panel panel-gold">
              <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
                <img
                  src={`/portraits/${def.id}.png`}
                  alt={def.name}
                  className={`inspector-portrait cost-${def.cost}`}
                />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                    <span className="font-display" style={{ fontWeight: 800, fontSize: 15, color: 'var(--gold-bright)' }}>
                      {def.name}
                    </span>
                    <button
                      className="btn btn-ghost"
                      style={{ padding: '2px 7px', fontSize: 11 }}
                      onClick={() => {
                        setInspectedUnit(null);
                        setSelectedUnitId(null);
                      }}
                    >
                      ✕
                    </button>
                  </div>
                  <div style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 12, marginTop: 2 }}>
                    <span style={{ color: inspectedUnit.star === 3 ? '#facc15' : inspectedUnit.star === 2 ? '#e2e8f0' : '#b8a37c' }}>
                      {'★'.repeat(inspectedUnit.star)}
                    </span>
                    <span style={{ color: COST_COLORS[def.cost - 1], fontWeight: 700 }}>{def.cost}g</span>
                    <span style={{ color: '#cbd5e1' }}>
                      {TRAITS[def.origin].icon} {TRAITS[def.origin].name} · {TRAITS[def.unitClass].icon} {TRAITS[def.unitClass].name}
                    </span>
                  </div>
                </div>
              </div>

              <div className="inspector-stats-grid">
                <div className="stat-pill">
                  <span>❤️ Vida</span>
                  <strong>{inspectedUnit.location === 'combat' ? `${curHp}/${maxHp}` : maxHp}</strong>
                </div>
                <div className="stat-pill">
                  <span>💧 Maná</span>
                  <strong>{curMana}/{manaMax}</strong>
                </div>
                <div className="stat-pill">
                  <span>⚔️ Ataque</span>
                  <strong>{atk}</strong>
                </div>
                <div className="stat-pill">
                  <span>⚡ Vel. Atq.</span>
                  <strong>{aspd.toFixed(2)}/s</strong>
                </div>
                <div className="stat-pill">
                  <span>🛡️ Armadura</span>
                  <strong>{armor}</strong>
                </div>
                <div className="stat-pill">
                  <span>🎯 Alcance</span>
                  <strong>{range === 1 ? '1 (Mele)' : `${range} cas.`}</strong>
                </div>
              </div>

              <div className="inspector-ability">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 3 }}>
                  <span className="font-display" style={{ fontWeight: 700, fontSize: 13, color: def.accentColor }}>
                    ✨ {def.abilityName}
                  </span>
                  <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--gold-bright)' }}>Poder: {abPower}</span>
                </div>
                <div style={{ fontSize: 13, color: '#e5d8bc', lineHeight: 1.3 }}>{def.abilityDesc}</div>
              </div>

              {inspectedUnit.canSell && (
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                  <span style={{ fontSize: 11, color: 'var(--parchment-muted)' }}>
                    {game.phase === 'combat' ? 'Mueve por el banquillo o arrastra abajo' : 'Arrastra para mover o abajo para vender'}
                  </span>
                  <button
                    className="btn btn-danger"
                    style={{ padding: '4px 10px', fontSize: 11 }}
                    onClick={() => {
                      socketRef.current?.emit('game:sell', inspectedUnit.instanceId);
                      setSelectedUnitId(null);
                      setInspectedUnit(null);
                    }}
                  >
                    Vender (+{sellVal}g)
                  </button>
                </div>
              )}
            </div>
          );
        })()}

        {/* Eliminated Banner — lets defeated players return cleanly to the main menu anytime! */}
        {me.eliminated && game.phase !== 'finished' && (
          <div className="eliminated-banner">
            <span className="font-display" style={{ fontWeight: 700, color: 'var(--gold-bright)' }}>
              ☠️ Has caído · Puesto #{me.placement ?? '?'}
            </span>
            <button className="btn btn-primary" style={{ padding: '5px 12px', fontSize: 12 }} onClick={leaveMatchToMenu}>
              Volver al Menú
            </button>
          </div>
        )}

        {/* Drag-down-to-sell overlay (only takes over bottom when dragging into sell zone!) */}
        {dragUnit && isOverSell && (
          <div className="sell-drop-zone active">
            <span>🗑️</span>
            <span>
              Suelta aquí para vender <strong>{UNITS[dragUnit.defId].name}</strong> (+
              {getUnitSellValue(UNITS[dragUnit.defId].cost, dragUnit.star)}g)
            </span>
          </div>
        )}

        {/* Bottom Compact Shop + TFT XP Bar + 10% Interest (max 50g) + Shop Lock */}
        {!(dragUnit && isOverSell) && (() => {
          const interest = computeGoldInterest(me.gold);
          return (
            <div className={`hud-bottom panel panel-gold ${game.myShopLocked ? 'shop-locked' : ''}`}>
              <div className="shop-controls">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 12 }}>
                  <span
                    style={{ color: 'var(--gold-bright)', fontWeight: 800, display: 'inline-flex', alignItems: 'center', gap: 5 }}
                    title="Interés: obtienes el 10% de tu oro cada ronda hasta un máximo de 50g (+5g de interés)."
                  >
                    🪙 {me.gold}g
                    <span className="interest-badge">+{interest}</span>
                  </span>
                  <span style={{ color: '#bae6fd', fontWeight: 700 }}>
                    Nv.{me.level} · {me.level >= 9 ? 'MAX' : `${me.xp}/${me.xpToNext}`}
                  </span>
                </div>
                <div
                  className="interest-pips"
                  title={`Interés por oro: ${interest}/5 (10% hasta 50g máximo)`}
                >
                  {[1, 2, 3, 4, 5].map((pip) => (
                    <span key={pip} className={`interest-pip ${interest >= pip ? 'lit' : ''}`} />
                  ))}
                  <span style={{ fontSize: 10, color: 'var(--parchment-muted)', marginLeft: 4 }}>
                    Interés {interest * 10 > 0 ? `+${interest}g` : '0g'} (máx 50g)
                  </span>
                </div>
                <div className="xp-bar-wrap">
                  <div className="xp-bar-fill" style={{ width: `${xpPct}%` }} />
                </div>
                <div className="odds-row">
                  {odds.map((o, idx) => (
                    <span key={idx} style={{ color: COST_COLORS[idx] }}>
                      {Math.round(o * 100)}%
                    </span>
                  ))}
                  <span style={{ color: '#94a3b8' }}>({me.boardUnits.length}/{me.level})</span>
                </div>
                <div style={{ display: 'flex', gap: 4 }}>
                  <button
                    className="btn btn-arcane"
                    style={{ flex: 1, padding: '5px 5px', fontSize: 11 }}
                    disabled={me.gold < 4 || me.level >= 9}
                    onClick={() => socketRef.current?.emit('game:buyXp')}
                  >
                    +4 XP (F)
                  </button>
                  <button
                    className="btn btn-primary"
                    style={{ flex: 1, padding: '5px 5px', fontSize: 11 }}
                    disabled={me.gold < 2}
                    onClick={() => socketRef.current?.emit('game:reroll')}
                  >
                    🎲 2g (D)
                  </button>
                  <button
                    className={`btn ${game.myShopLocked ? 'btn-primary' : 'btn-ghost'}`}
                    style={{ padding: '5px 8px', fontSize: 12 }}
                    title={game.myShopLocked ? 'Desbloquear tienda (L)' : 'Bloquear tienda para la siguiente ronda (L)'}
                    onClick={() => socketRef.current?.emit('game:toggleLock')}
                  >
                    {game.myShopLocked ? '🔒' : '🔓'}
                  </button>
                </div>
              </div>

              <div className="shop-cards">
                {game.myShop.map((slot) => {
                  const def = slot.defId && !slot.purchased ? UNITS[slot.defId] : null;
                  if (!def) return <div key={slot.slotIndex} className="shop-card empty" />;
                  return (
                    <button
                      key={slot.slotIndex}
                      className={`shop-card cost-${def.cost}`}
                      disabled={me.gold < def.cost}
                      onClick={() => socketRef.current?.emit('game:buy', slot.slotIndex)}
                    >
                      <img src={`/portraits/${def.id}.png`} alt={def.name} />
                      <div className="shop-card-overlay">
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 11 }}>
                          <span style={{ fontWeight: 700, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                            {def.name}
                          </span>
                          <span style={{ color: 'var(--gold-bright)', fontWeight: 800, marginLeft: 4 }}>{def.cost}g</span>
                        </div>
                        <div style={{ display: 'flex', gap: 5, fontSize: 10, color: '#cbd5e1' }}>
                          <span>{TRAITS[def.origin].icon} {TRAITS[def.origin].name}</span>
                          <span>{TRAITS[def.unitClass].icon} {TRAITS[def.unitClass].name}</span>
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })()}

        {/* Match End Summary */}
        {game.phase === 'finished' && game.results && (
          <div className="modal-backdrop">
            <div className="modal-card panel panel-gold">
              <h2 className="font-display" style={{ margin: 0, textAlign: 'center', color: 'var(--gold-bright)' }}>
                Resultado de la Partida
              </h2>
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>#</th>
                      <th>Jugador</th>
                      <th>PL</th>
                      <th>Rango</th>
                    </tr>
                  </thead>
                  <tbody>
                    {game.results.map((r) => (
                      <tr key={r.playerId} style={r.playerId === user.id ? { background: 'rgba(245,193,86,0.12)' } : undefined}>
                        <td style={{ fontWeight: 700 }}>#{r.placement}</td>
                        <td>{r.name}</td>
                        <td style={{ fontWeight: 700, color: r.lpDelta >= 0 ? '#34d399' : '#f87171' }}>
                          {r.isBot ? '—' : `${r.lpDelta >= 0 ? '+' : ''}${r.lpDelta}`}
                        </td>
                        <td>{r.isBot ? 'Bot' : formatRank(r.newTier, r.newDivision, r.newLp)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <button className="btn btn-primary" onClick={leaveMatchToMenu}>
                Volver al Menú Principal
              </button>
            </div>
          </div>
        )}
      </div>
    );
  }

  // ===================== MAIN MENU =====================
  const tierInfo = getTierInfo(user.rankTier);

  return (
    <div className="screen-scroll">
      <div className="menu-shell">
        <div className="panel hero-card">
          <div>
            <h1 className="brand-title">ARCANA TACTICS</h1>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 6, flexWrap: 'wrap' }}>
              <span style={{ fontWeight: 700, fontSize: 16 }}>{user.name}</span>
              <span
                style={{
                  padding: '3px 10px',
                  borderRadius: 99,
                  fontSize: 12,
                  fontWeight: 700,
                  background: 'rgba(255,255,255,0.08)',
                  color: tierInfo.color,
                  border: `1px solid ${tierInfo.color}`,
                }}
              >
                {tierInfo.icon} {formatRank(user.rankTier, user.rankDivision, user.lp)}
              </span>
              <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                {user.wins} Victorias · {user.matchesPlayed} Partidas
              </span>
            </div>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {installPrompt && (
              <button
                className="btn btn-arcane"
                onClick={async () => {
                  installPrompt.prompt();
                  await installPrompt.userChoice;
                  setInstallPrompt(null);
                }}
              >
                📲 Instalar App
              </button>
            )}
            <span
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                padding: '6px 10px',
                borderRadius: 8,
                fontSize: 11,
                color: dbMode === 'neon' ? '#34d399' : '#fde68a',
                background: 'rgba(15,23,42,0.8)',
                border: '1px solid var(--border-soft)',
              }}
            >
              DB: {dbMode === 'neon' ? 'Neon Postgres' : 'Local POC'}
            </span>
            <button className="btn btn-ghost" onClick={handleLogout}>
              Cerrar sesión
            </button>
          </div>
        </div>

        <div className="tabs">
          <button className={`tab-btn ${tab === 'play' ? 'active' : ''}`} onClick={() => setTab('play')}>
            ⚔️ Jugar y Salas
          </button>
          <button className={`tab-btn ${tab === 'leaderboard' ? 'active' : ''}`} onClick={() => setTab('leaderboard')}>
            🏆 Clasificación
          </button>
          <button className={`tab-btn ${tab === 'codex' ? 'active' : ''}`} onClick={() => setTab('codex')}>
            📖 Criaturas y Sinergias
          </button>
          <button className={`tab-btn ${tab === 'ranks' ? 'active' : ''}`} onClick={() => setTab('ranks')}>
            👑 Rangos
          </button>
        </div>

        {tab === 'play' && !room && (
          <div className="menu-grid">
            <div className="panel panel-gold" style={{ padding: 22, display: 'flex', flexDirection: 'column', gap: 14 }}>
              <h2 className="font-display" style={{ margin: 0, color: 'var(--gold-bright)' }}>
                Buscar Partida (8 Jugadores)
              </h2>
              <p style={{ margin: 0, fontSize: 13, color: 'var(--text-muted)' }}>
                El emparejamiento agrupa jugadores en salas de 8. Si no se llena en <strong>1 minuto</strong>, se completa con bots inteligentes.
              </p>
              {queueStatus.inQueue ? (
                <div
                  style={{
                    padding: 16,
                    borderRadius: 5,
                    background: 'rgba(201,154,58,0.12)',
                    border: '1px solid rgba(218,175,78,0.55)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 10,
                    textAlign: 'center',
                  }}
                >
                  <div className="font-display" style={{ fontSize: 20, fontWeight: 800, color: 'var(--gold-bright)' }}>
                    {queueStatus.playersFound} / {queueStatus.maxPlayers} Invocadores
                  </div>
                  <div style={{ fontSize: 15 }}>
                    Completando huestes con bots en <strong>{queueStatus.secondsRemaining}s</strong>
                  </div>
                  <button className="btn btn-danger" onClick={() => socketRef.current?.emit('queue:leave')}>
                    Cancelar búsqueda
                  </button>
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  <button className="btn btn-primary" style={{ padding: 13, fontSize: 14 }} onClick={() => socketRef.current?.emit('queue:join')}>
                    ⚡ Buscar Partida (8 Jugadores)
                  </button>
                  <button
                    className="btn btn-emerald"
                    style={{ padding: 12, fontSize: 13 }}
                    onClick={() => socketRef.current?.emit('solo:start')}
                  >
                    🤖 Jugar Ahora vs 7 Bots
                  </button>
                </div>
              )}
            </div>

            <div className="panel" style={{ padding: 22, display: 'flex', flexDirection: 'column', gap: 14 }}>
              <h2 className="font-display" style={{ margin: 0 }}>
                Sala con Amigos
              </h2>
              <p style={{ margin: 0, fontSize: 13, color: 'var(--text-muted)' }}>
                Crea una sala privada, comparte el enlace de invitación o inicia al instante completando con bots.
              </p>
              <button
                className="btn btn-arcane"
                style={{ padding: 13 }}
                onClick={() => socketRef.current?.emit('room:create', { isPrivate: true, autoFillBots: true })}
              >
                ➕ Crear Sala Privada
              </button>
              <div style={{ display: 'flex', gap: 8 }}>
                <input
                  className="input"
                  placeholder="Código de sala (ej. AB12CD)"
                  value={roomInput}
                  onChange={(e) => setRoomInput(e.target.value.toUpperCase())}
                />
                <button className="btn btn-ghost" onClick={() => socketRef.current?.emit('room:join', roomInput)}>
                  Unirse
                </button>
              </div>
              {roomError && <div style={{ color: 'var(--danger)', fontSize: 12 }}>{roomError}</div>}
            </div>
          </div>
        )}

        {tab === 'play' && room && (
          <div className="panel panel-gold" style={{ padding: 22, display: 'flex', flexDirection: 'column', gap: 16 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
              <div>
                <h2 className="font-display" style={{ margin: 0, color: 'var(--gold-bright)' }}>
                  Sala: {room.code}
                </h2>
                <p style={{ margin: '4px 0 0', fontSize: 13, color: 'var(--text-muted)' }}>
                  Invita a tus amigos con el código o enlace. Los huecos libres se llenan con bots.
                </p>
              </div>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <button className="btn btn-ghost" onClick={() => copyInviteLink(room.code)}>
                  📋 Invitar Amigos
                </button>
                <button className="btn btn-danger" onClick={() => socketRef.current?.emit('room:leave')}>
                  Salir
                </button>
                {room.hostId === user.id && (
                  <button className="btn btn-primary" onClick={() => socketRef.current?.emit('room:start')}>
                    🚀 Iniciar Partida
                  </button>
                )}
              </div>
            </div>
            <div className="seat-grid">
              {room.seats.map((seat) => (
                <div key={seat.seatIndex} className={`seat-card ${seat.isHost ? 'host' : seat.playerId ? 'human' : ''}`}>
                  <div>
                    <div style={{ fontWeight: 700, fontSize: 14 }}>{seat.name || 'Vacío'}</div>
                    <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                      {seat.isHost ? '👑 Anfitrión' : seat.isBot ? '🤖 Bot automático' : 'Jugador'}
                    </div>
                  </div>
                  <span style={{ fontSize: 18 }}>{seat.isBot ? '🤖' : '🛡️'}</span>
                </div>
              ))}
            </div>
          </div>
        )}

        {tab === 'leaderboard' && (
          <div className="panel" style={{ padding: 20 }}>
            <h2 className="font-display" style={{ marginTop: 0, color: 'var(--gold-bright)' }}>
              Clasificación del Reino
            </h2>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>#</th>
                    <th>Invocador</th>
                    <th>Rango</th>
                    <th>Victorias</th>
                    <th>Partidas</th>
                  </tr>
                </thead>
                <tbody>
                  {leaderboard.map((p, idx) => {
                    const ti = getTierInfo(p.rankTier);
                    return (
                      <tr key={p.id} style={p.id === user.id ? { background: 'rgba(245,193,86,0.12)' } : undefined}>
                        <td style={{ fontWeight: 700 }}>#{idx + 1}</td>
                        <td style={{ fontWeight: 600 }}>{p.name}</td>
                        <td style={{ color: ti.color, fontWeight: 600 }}>
                          {ti.icon} {formatRank(p.rankTier, p.rankDivision, p.lp)}
                        </td>
                        <td>{p.wins}</td>
                        <td>{p.matchesPlayed}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {tab === 'codex' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
            <div className="panel" style={{ padding: 18 }}>
              <h3 className="font-display" style={{ marginTop: 0, color: 'var(--gold-bright)' }}>
                Sinergias (Orígenes y Clases)
              </h3>
              <div className="menu-grid">
                {Object.values(TRAITS).map((t) => (
                  <div key={t.id} style={{ padding: 12, borderRadius: 10, background: 'rgba(15,23,42,0.75)', border: '1px solid var(--border-soft)' }}>
                    <div style={{ fontWeight: 700, color: t.color }}>
                      {t.icon} {t.name}{' '}
                      <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>({t.kind === 'origin' ? 'Origen' : 'Clase'})</span>
                    </div>
                    <p style={{ fontSize: 12, color: 'var(--text-muted)', margin: '6px 0' }}>{t.description}</p>
                    {t.thresholds.map((th) => (
                      <div key={th.count} style={{ fontSize: 12 }}>
                        <strong>({th.count})</strong> {th.label}
                      </div>
                    ))}
                  </div>
                ))}
              </div>
            </div>

            <div className="panel" style={{ padding: 18 }}>
              <h3 className="font-display" style={{ marginTop: 0, color: 'var(--gold-bright)' }}>
                {UNIT_LIST.length} Criaturas 3D Animadas · Retratos IA & Relieve en Blender
              </h3>
              <div className="seat-grid">
                {UNIT_LIST.map((u) => (
                  <div key={u.id} className="codex-card" style={{ borderColor: u.color }}>
                    <img src={`/portraits/${u.id}.png`} alt={u.name} />
                    <div style={{ padding: 10 }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 700 }}>
                        <span>{u.name}</span>
                        <span style={{ color: 'var(--gold-bright)' }}>{u.cost}g</span>
                      </div>
                      <div style={{ fontSize: 11, color: '#cbd5e1', margin: '4px 0' }}>
                        {TRAITS[u.origin].icon} {TRAITS[u.origin].name} · {TRAITS[u.unitClass].icon} {TRAITS[u.unitClass].name}
                      </div>
                      <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                        <strong>{u.abilityName}:</strong> {u.abilityDesc}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {tab === 'ranks' && (
          <div className="panel" style={{ padding: 20 }}>
            <h2 className="font-display" style={{ marginTop: 0, color: 'var(--gold-bright)' }}>
              Sistema de Rangos (Puntos de Leyenda)
            </h2>
            <p style={{ fontSize: 13, color: 'var(--text-muted)' }}>
              1º (+45 PL) · 2º (+32) · 3º (+20) · 4º (+10) · 5º (-8) · 6º (-18) · 7º (-28) · 8º (-38)
            </p>
            <div className="seat-grid">
              {RANK_TIERS.map((rt) => (
                <div key={rt.id} className="seat-card" style={{ borderColor: rt.color }}>
                  <div>
                    <div style={{ fontWeight: 700, color: rt.color }}>{rt.name}</div>
                    <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                      {rt.hasDivisions ? 'Divisiones IV → I' : 'Rango Élite'}
                    </div>
                  </div>
                  <span style={{ fontSize: 22 }}>{rt.icon}</span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {toast && (
        <div
          className="panel panel-gold"
          style={{
            position: 'fixed',
            bottom: 20,
            left: '50%',
            transform: 'translateX(-50%)',
            padding: '10px 18px',
            fontSize: 13,
            zIndex: 80,
          }}
        >
          {toast}
        </div>
      )}
    </div>
  );
}
