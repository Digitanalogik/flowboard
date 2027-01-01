import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, ApiError, UNAUTHORIZED_EVENT } from './api';

function mockFetch(status: number, body?: unknown): ReturnType<typeof vi.fn> {
  const fetchMock = vi.fn().mockResolvedValue(
    new Response(body === undefined ? null : JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' },
    })
  );
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

function requestHeaders(fetchMock: ReturnType<typeof vi.fn>): Headers {
  const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
  return new Headers(init.headers);
}

describe('api session wiring (BL-49)', () => {
  beforeEach(() => {
    document.cookie = 'fb_csrf=csrf-token-123; path=/';
  });

  afterEach(() => {
    document.cookie = 'fb_csrf=; Max-Age=0; path=/';
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('attaches the CSRF header to mutating verbs and not to reads', async () => {
    const post = mockFetch(201, { id: 's1' });
    await api.createState({ name: 'Todo', color: '#111111' });
    expect(post.mock.calls[0][0]).toBe('/api/states');
    expect(requestHeaders(post).get('X-CSRF-Token')).toBe('csrf-token-123');
    expect(requestHeaders(post).get('Content-Type')).toBe('application/json');
    expect((post.mock.calls[0][1] as RequestInit).credentials).toBe(
      'same-origin'
    );

    const get = mockFetch(200, []);
    await api.states();
    expect(requestHeaders(get).get('X-CSRF-Token')).toBeNull();

    const del = mockFetch(204);
    await api.deleteTask('t1');
    expect(requestHeaders(del).get('X-CSRF-Token')).toBe('csrf-token-123');
  });

  it('omits the CSRF header when no token cookie is present', async () => {
    document.cookie = 'fb_csrf=; Max-Age=0; path=/';
    const post = mockFetch(201, { id: 's1' });
    await api.createState({ name: 'Todo', color: '#111111' });
    expect(requestHeaders(post).get('X-CSRF-Token')).toBeNull();
  });

  it('emits the unauthorized event and throws a 401 ApiError', async () => {
    const listener = vi.fn();
    window.addEventListener(UNAUTHORIZED_EVENT, listener);
    mockFetch(401, { statusCode: 401, message: 'Authentication required' });
    await expect(api.tasks()).rejects.toMatchObject({
      status: 401,
      message: 'Authentication required',
    });
    expect(listener).toHaveBeenCalledTimes(1);
    window.removeEventListener(UNAUTHORIZED_EVENT, listener);
  });

  it('replaces 403 payloads with a permission message', async () => {
    mockFetch(403, { statusCode: 403, message: 'Forbidden' });
    await expect(api.createAssignee({ name: 'Ada' })).rejects.toEqual(
      expect.objectContaining({
        status: 403,
        message: 'You do not have permission to perform that action.',
      })
    );
  });

  it('shows the reason for a 403 when the server gives one', async () => {
    const message = 'Flowboard does not accept changes from this address.';
    mockFetch(403, { statusCode: 403, message, error: 'Forbidden' });
    await expect(api.createAssignee({ name: 'Ada' })).rejects.toThrow(message);
  });

  it('keeps validation messages and conflict payloads intact', async () => {
    mockFetch(400, { statusCode: 400, message: ['name should not be empty'] });
    await expect(api.createAssignee({ name: '' })).rejects.toBeInstanceOf(
      ApiError
    );
    mockFetch(400, { statusCode: 400, message: ['name should not be empty'] });
    await expect(api.createAssignee({ name: '' })).rejects.toThrow(
      'name should not be empty'
    );
    const conflictTask = { id: 't1', version: 2 };
    mockFetch(409, {
      statusCode: 409,
      message: 'Conflict',
      currentTask: conflictTask,
    });
    await expect(api.updateTask('t1', { title: 'x' })).rejects.toMatchObject({
      status: 409,
      currentTask: conflictTask,
    });
  });

  it('exposes session, logout and login URL helpers', async () => {
    const session = mockFetch(200, {
      authenticated: false,
      mode: 'enforced',
      principal: null,
    });
    await expect(api.session()).resolves.toEqual({
      authenticated: false,
      mode: 'enforced',
      principal: null,
    });
    expect(session.mock.calls[0][0]).toBe('/api/auth/session');

    const logout = mockFetch(204);
    await api.logout();
    expect(logout.mock.calls[0][0]).toBe('/api/auth/logout');
    expect((logout.mock.calls[0][1] as RequestInit).method).toBe('POST');
    expect(requestHeaders(logout).get('X-CSRF-Token')).toBe('csrf-token-123');

    expect(api.loginUrl('/archive?state=open')).toBe(
      '/api/auth/login?returnTo=%2Farchive%3Fstate%3Dopen'
    );
  });
});
