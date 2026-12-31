import jwt from 'jsonwebtoken';
import { OAuth2Client } from 'google-auth-library';
import { UserProfile } from '../../shared/src';

const JWT_SECRET = process.env.JWT_SECRET || 'arcana-tactics-dev-secret-change-in-prod';
const GOOGLE_CLIENT_ID = process.env.GOOGLE_CLIENT_ID || '';

const googleClient = GOOGLE_CLIENT_ID ? new OAuth2Client(GOOGLE_CLIENT_ID) : null;

export function getGoogleClientId(): string {
  return GOOGLE_CLIENT_ID;
}

export function signToken(user: UserProfile): string {
  return jwt.sign({ sub: user.id, name: user.name, isGuest: user.isGuest }, JWT_SECRET, {
    expiresIn: '14d',
  });
}

export function verifyToken(token: string): { sub: string; name: string; isGuest: boolean } | null {
  try {
    const decoded = jwt.verify(token, JWT_SECRET) as any;
    if (!decoded?.sub) return null;
    return { sub: String(decoded.sub), name: String(decoded.name || ''), isGuest: Boolean(decoded.isGuest) };
  } catch {
    return null;
  }
}

export async function verifyGoogleCredential(idToken: string): Promise<{
  googleSub: string;
  email?: string;
  name: string;
  avatarUrl?: string;
}> {
  if (!googleClient || !GOOGLE_CLIENT_ID) {
    throw new Error('GOOGLE_CLIENT_ID no está configurado en el servidor.');
  }
  const ticket = await googleClient.verifyIdToken({
    idToken,
    audience: GOOGLE_CLIENT_ID,
  });
  const payload = ticket.getPayload();
  if (!payload || !payload.sub) {
    throw new Error('Token de Google inválido.');
  }
  return {
    googleSub: payload.sub,
    email: payload.email,
    name: payload.name || payload.email?.split('@')[0] || 'Jugador',
    avatarUrl: payload.picture,
  };
}
