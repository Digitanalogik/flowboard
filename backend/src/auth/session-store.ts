import { Injectable } from '@nestjs/common';
import { randomToken, safeEqual, sha256Hex } from './crypto-utils';
import type { ActorType, Role } from './request-principal';

export interface SessionRecord {
  actorId: string;
  actorType: ActorType;
  roles: Role[];
  scopes: string[];
  workspaceId: string;
  email?: string;
  /** CSRF token bound to this session (double-submit + session binding). */
  csrfToken: string;
  createdAt: number;
  expiresAt: number;
}

export interface PendingAuthorization {
  /** sha256(state) — the map key; the raw state never persists server-side. */
  stateHash: string;
  /** sha256(browser transaction cookie) — binds the login to one browser. */
  browserHash: string;
  nonce: string;
  codeVerifier: string;
  redirectUri: string;
  returnTo: string;
  expiresAt: number;
}

export interface SessionInput {
  actorId: string;
  actorType: ActorType;
  roles: Role[];
  scopes: string[];
  workspaceId: string;
  email?: string;
  ttlSeconds: number;
}

const AUTHORIZATION_TTL_MS = 10 * 60 * 1000;
const MAX_SESSIONS = 10_000;
const MAX_PENDING_AUTHORIZATIONS = 5_000;

/**
 * Process-local session and login-transaction store (`BL-49`).
 *
 * Only SHA-256 digests of session ids, state values, and the browser
 * transaction cookie are kept in memory, so a heap dump or accidental log line
 * cannot be replayed. This is deliberate **single-replica** storage: the
 * backend runs `replicas: 1` with the `Recreate` strategy, and a restart signs
 * everyone out. Moving to a shared store (PostgreSQL or Redis) is a separate
 * migration slice; nothing in the public contract depends on where sessions
 * live.
 */
@Injectable()
export class InMemorySessionStore {
  private readonly sessions = new Map<string, SessionRecord>();
  private readonly pending = new Map<string, PendingAuthorization>();

  createSession(input: SessionInput): string {
    this.prune(this.sessions, MAX_SESSIONS);
    const sessionId = randomToken(32);
    const now = Date.now();
    this.sessions.set(sha256Hex(sessionId), {
      actorId: input.actorId,
      actorType: input.actorType,
      roles: input.roles,
      scopes: input.scopes,
      workspaceId: input.workspaceId,
      ...(input.email === undefined ? {} : { email: input.email }),
      csrfToken: randomToken(32),
      createdAt: now,
      expiresAt: now + input.ttlSeconds * 1000,
    });
    return sessionId;
  }

  getSession(sessionId: string): SessionRecord | undefined {
    const key = sha256Hex(sessionId);
    const session = this.sessions.get(key);
    if (!session) return undefined;
    if (session.expiresAt <= Date.now()) {
      this.sessions.delete(key);
      return undefined;
    }
    return session;
  }

  deleteSession(sessionId: string): boolean {
    return this.sessions.delete(sha256Hex(sessionId));
  }

  /** Ends every session of one identity, in whichever browser it is open. */
  deleteSessionsOf(actorId: string): void {
    for (const [key, session] of this.sessions) {
      if (session.actorId === actorId) this.sessions.delete(key);
    }
  }

  /** Stores a pending authorization and returns the browser cookie token. */
  startAuthorization(input: {
    state: string;
    nonce: string;
    codeVerifier: string;
    redirectUri: string;
    returnTo: string;
  }): string {
    this.prune(this.pending, MAX_PENDING_AUTHORIZATIONS);
    const browserToken = randomToken(32);
    const stateHash = sha256Hex(input.state);
    this.pending.set(stateHash, {
      stateHash,
      browserHash: sha256Hex(browserToken),
      nonce: input.nonce,
      codeVerifier: input.codeVerifier,
      redirectUri: input.redirectUri,
      returnTo: input.returnTo,
      expiresAt: Date.now() + AUTHORIZATION_TTL_MS,
    });
    return browserToken;
  }

  /**
   * Single-use redemption of a pending authorization. The record is removed on
   * the first attempt whatever the outcome, so replayed or mismatched states
   * can never be retried into a session.
   */
  consumeAuthorization(
    state: string,
    browserToken: string | undefined
  ): PendingAuthorization | undefined {
    const stateHash = sha256Hex(state);
    const pending = this.pending.get(stateHash);
    if (!pending) return undefined;
    this.pending.delete(stateHash);
    if (pending.expiresAt <= Date.now()) return undefined;
    if (!browserToken) return undefined;
    if (!safeEqual(sha256Hex(browserToken), pending.browserHash))
      return undefined;
    return pending;
  }

  /** Test seam: drops every session and pending authorization. */
  clear(): void {
    this.sessions.clear();
    this.pending.clear();
  }

  private prune<T extends { expiresAt: number }>(
    map: Map<string, T>,
    limit: number
  ): void {
    const now = Date.now();
    for (const [key, value] of map) {
      if (value.expiresAt <= now) map.delete(key);
    }
    while (map.size >= limit) {
      const oldest = map.keys().next();
      if (oldest.done) break;
      map.delete(oldest.value);
    }
  }
}
