import crypto from 'crypto';
import type { NextFunction, Request, Response } from 'express';
import type { ScraperRepository } from '../db/scraperRepository.ts';

const FALLBACK_SESSION_SECRET = crypto.randomBytes(32);

function getSigningKey(): Buffer {
  const configured = process.env.ADMIN_SESSION_SECRET?.trim();
  if (configured && configured.length >= 16) {
    return crypto.createHash('sha256').update(configured).digest();
  }
  return FALLBACK_SESSION_SECRET;
}

function hashPasscode(passcode: string, salt: string): string {
  return crypto.scryptSync(passcode, salt, 64).toString('hex');
}

function constantTimeEquals(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export class AdminAuthManager {
  private readonly revokedTokens = new Set<string>();
  private readonly repo: ScraperRepository;

  constructor(repo: ScraperRepository) {
    this.repo = repo;
  }

  isEnvPasscodeConfigured(): boolean {
    return Boolean(process.env.ADMIN_PASSCODE?.trim());
  }

  isSetupRequired(): boolean {
    if (this.isEnvPasscodeConfigured()) return false;
    return this.repo.getAdminPasscodeRecord() === null;
  }

  claimInitialPasscode(passcode: string): { ok: boolean; error?: string } {
    const clean = passcode.trim();
    if (clean.length < 6 || clean.length > 128) {
      return { ok: false, error: 'Admin passcode must be between 6 and 128 characters.' };
    }
    if (this.isEnvPasscodeConfigured() || this.repo.getAdminPasscodeRecord() !== null) {
      return { ok: false, error: 'Admin passcode is already configured.' };
    }

    const salt = crypto.randomBytes(16).toString('hex');
    const hashed = hashPasscode(clean, salt);
    const claimed = this.repo.claimAdminPasscodeAtomically(hashed, salt);
    if (!claimed) {
      return { ok: false, error: 'Admin passcode was already claimed.' };
    }
    return { ok: true };
  }

  verifyPasscode(passcode: string): boolean {
    const clean = passcode.trim();
    if (!clean) return false;

    const envPasscode = process.env.ADMIN_PASSCODE?.trim();
    if (envPasscode) {
      return constantTimeEquals(clean, envPasscode);
    }

    const record = this.repo.getAdminPasscodeRecord();
    if (!record) return false;
    const candidateHash = hashPasscode(clean, record.salt);
    return constantTimeEquals(candidateHash, record.passcodeHash);
  }

  issueToken(): { token: string; expiresAt: string } {
    const expMs = Date.now() + 12 * 60 * 60 * 1000;
    const jti = crypto.randomBytes(12).toString('hex');
    const payload = Buffer.from(JSON.stringify({ role: 'admin', exp: expMs, jti })).toString('base64url');
    const sig = crypto
      .createHmac('sha256', getSigningKey())
      .update(payload)
      .digest('base64url');
    return {
      token: `${payload}.${sig}`,
      expiresAt: new Date(expMs).toISOString(),
    };
  }

  verifyToken(token: string | undefined | null): boolean {
    if (!token || typeof token !== 'string') return false;
    const dotIdx = token.indexOf('.');
    if (dotIdx <= 0) return false;

    const payload = token.slice(0, dotIdx);
    const sig = token.slice(dotIdx + 1);
    const expectedSig = crypto
      .createHmac('sha256', getSigningKey())
      .update(payload)
      .digest('base64url');

    if (!constantTimeEquals(sig, expectedSig)) return false;

    try {
      const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
        role?: string;
        exp?: number;
        jti?: string;
      };
      if (parsed.role !== 'admin' || typeof parsed.exp !== 'number' || parsed.exp <= Date.now()) {
        return false;
      }
      if (parsed.jti && this.revokedTokens.has(parsed.jti)) {
        return false;
      }
      return true;
    } catch {
      return false;
    }
  }

  revokeToken(token: string | undefined | null): void {
    if (!token || typeof token !== 'string') return;
    const dotIdx = token.indexOf('.');
    if (dotIdx <= 0) return;
    try {
      const parsed = JSON.parse(
        Buffer.from(token.slice(0, dotIdx), 'base64url').toString('utf8')
      ) as { jti?: string };
      if (parsed.jti) this.revokedTokens.add(parsed.jti);
    } catch {
      // Ignore malformed token on logout
    }
  }

  extractBearerToken(req: Request): string | null {
    const authHeader = req.headers.authorization;
    if (typeof authHeader !== 'string') return null;
    const match = authHeader.match(/^Bearer\s+(.+)$/i);
    return match ? match[1]!.trim() : null;
  }

  requireAdmin = (req: Request, res: Response, next: NextFunction) => {
    const token = this.extractBearerToken(req);
    if (!this.verifyToken(token)) {
      return res.status(401).json({ error: 'Admin authentication required.' });
    }
    return next();
  };
}
