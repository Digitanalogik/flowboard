import 'reflect-metadata';
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  INestApplication,
  Patch,
  Post,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ThrottlerModule } from '@nestjs/throttler';
import { throttleOptions } from '../src/common/throttler.guard';
import { parseAllowedOrigins } from '../src/common/request-origin';
import { setStructuredLogSink } from '../src/common/structured-logger';
import { configureApp } from '../src/configure-app';
import { messageOf, rawRequest, type RawAnswer } from './support/raw-request';

/** Counts the writes that got through, whatever the answer says. */
let writes = 0;

@Controller('probe')
class ProbeController {
  @Get()
  read() {
    return { ok: true };
  }

  @Post()
  @HttpCode(201)
  create(@Body() body: unknown) {
    writes += 1;
    return { body: body ?? null };
  }

  @Patch()
  update() {
    writes += 1;
  }

  @Delete()
  remove() {
    writes += 1;
  }
}

// The slash is what people copy. Browsers never send it.
const LISTED = 'https://board.example/, http://nas.example:3000';
const IP_HOST = '192.0.2.10:30080';

describe('requests only from the app itself', () => {
  let app: INestApplication;
  let port: number;
  let log: string[];
  const savedOrigins = process.env.CORS_ORIGINS;

  function restoreOrigins(): void {
    if (savedOrigins === undefined) delete process.env.CORS_ORIGINS;
    else process.env.CORS_ORIGINS = savedOrigins;
  }

  async function createApp(): Promise<INestApplication> {
    const moduleRef = await Test.createTestingModule({
      imports: [ThrottlerModule.forRoot(throttleOptions())],
      controllers: [ProbeController],
    }).compile();
    return moduleRef.createNestApplication({ logger: false });
  }

  function send(
    method: string,
    headers: Record<string, string>,
    body?: string,
    path = '/api/probe'
  ): Promise<RawAnswer> {
    return rawRequest(port, { method, path, headers, body });
  }

  function loggedCode(): unknown {
    const last = log.at(-1);
    return last && (JSON.parse(last) as { errorCode: unknown }).errorCode;
  }

  beforeAll(async () => {
    process.env.CORS_ORIGINS = LISTED;
    app = await createApp();
    configureApp(app);
    await app.listen(0, '127.0.0.1');
    port = Number(new URL(await app.getUrl()).port);
  });

  afterAll(async () => {
    restoreOrigins();
    await app?.close();
  });

  beforeEach(() => {
    writes = 0;
    log = [];
    setStructuredLogSink(line => log.push(line));
  });

  afterEach(() => setStructuredLogSink());

  describe('host names', () => {
    it.each([
      'localhost',
      'LocalHost:8080',
      '127.0.0.1:8080',
      // An address cannot be a foreign name. Probes and most boards use one.
      IP_HOST,
      '[2001:db8::10]:30080',
      'board.example',
      'BOARD.example:8443',
      'nas.example',
    ])('answers under %s', async host => {
      expect((await send('GET', { host })).status).toBe(200);
      expect((await send('POST', { host })).status).toBe(201);
    });

    it.each([
      'other.example',
      'other.example:3000',
      'board.example.other.example',
      'notboard.example',
      'localhost.other.example',
      '192.0.2.10.other.example',
      '',
    ])('refuses everything under "%s"', async host => {
      for (const method of ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS']) {
        // A page under that name is on the same origin as the board.
        const answer = await send(method, { host, origin: `http://${host}` });
        expect(answer.status).toBe(421);
        expect(messageOf(answer)).toContain('CORS_ORIGINS');
        expect(loggedCode()).toBe('UNKNOWN_HOST');
      }
      expect(writes).toBe(0);
    });

    it('does not believe a forwarded host name', async () => {
      const answer = await send('GET', {
        host: 'other.example',
        'x-forwarded-host': 'board.example',
      });
      expect(answer.status).toBe(421);
    });

    it('covers the API documentation, which bypasses the router', async () => {
      const docs = '/api/docs-json';
      const known = await send('GET', { host: 'localhost' }, undefined, docs);
      expect(known.status).toBe(200);
      const foreign = { host: 'other.example' };
      const answer = await send('GET', foreign, undefined, docs);
      expect(answer.status).toBe(421);
    });
  });

  describe('writes', () => {
    it.each([
      ['a script, which sends no origin', IP_HOST, undefined],
      ['the board at an IP address', IP_HOST, `http://${IP_HOST}`],
      ['the board behind HTTPS', '192.0.2.10', 'https://192.0.2.10'],
      ['a default port in the host', '192.0.2.10:443', 'https://192.0.2.10'],
      ['a proxy that changes the host', IP_HOST, 'https://board.example'],
      ['another listed address', IP_HOST, 'http://nas.example:3000'],
    ])('accepts %s', async (_name, host, origin) => {
      for (const method of ['POST', 'PATCH', 'DELETE']) {
        const { status } = await send(method, {
          host,
          ...(origin === undefined ? {} : { origin }),
        });
        expect(status).toBeLessThan(300);
      }
      expect(writes).toBe(3);
    });

    it.each([
      'http://other.example',
      // Sandboxed frames and pages without a referrer.
      'null',
      '',
      // Another program on the same computer.
      'http://192.0.2.10',
      'http://192.0.2.10:9999',
      // A listed name counts only with its own scheme and port.
      'http://board.example',
      'http://nas.example',
      // `URL` gives all of these the same opaque origin.
      'file://',
      'chrome-extension://abcdefgh',
    ])('refuses a page from "%s"', async origin => {
      for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
        const answer = await send(method, { host: IP_HOST, origin });
        expect(answer.status).toBe(403);
        expect(messageOf(answer)).toContain('CORS_ORIGINS');
        expect(loggedCode()).toBe('UNKNOWN_ORIGIN');
      }
      expect(writes).toBe(0);
    });

    it('lets only listed addresses read across origins', async () => {
      const readBy = async (origin: string): Promise<unknown> => {
        const answer = await send('GET', { host: IP_HOST, origin });
        expect(answer.status).toBe(200);
        // Without this header, the browser hides the answer from the page.
        return answer.headers['access-control-allow-origin'];
      };
      expect(await readBy('http://other.example')).toBeUndefined();
      expect(await readBy('https://board.example')).toBe(
        'https://board.example'
      );
    });
  });

  describe('bodies', () => {
    const json = '{"name":"made up"}';

    it.each(['application/json', 'Application/JSON; charset=utf-8'])(
      'reads %s',
      async type => {
        const headers = { host: IP_HOST, 'content-type': type };
        expect((await send('POST', headers, json)).status).toBe(201);
      }
    );

    it.each([
      'application/x-www-form-urlencoded',
      'multipart/form-data; boundary=x',
      'text/plain;charset=UTF-8',
      'application/jsonp',
    ])('refuses %s', async type => {
      const headers = { host: IP_HOST, 'content-type': type };
      for (const method of ['POST', 'PATCH', 'DELETE']) {
        const answer = await send(method, headers, json);
        expect(answer.status).toBe(415);
        expect(messageOf(answer)).toContain('application/json');
      }
      const chunked = { ...headers, 'transfer-encoding': 'chunked' };
      expect((await send('POST', chunked, json)).status).toBe(415);
      expect(writes).toBe(0);
    });

    it('accepts an empty write that names a form type, as PowerShell sends', async () => {
      const { status } = await send('POST', {
        host: IP_HOST,
        'content-type': 'application/x-www-form-urlencoded',
        'content-length': '0',
      });
      expect(status).toBe(201);
    });
  });

  describe('CORS_ORIGINS', () => {
    it('reads addresses the way people copy them from a browser', () => {
      expect(
        parseAllowedOrigins(
          ' http://Board.example:80/ ,https://nas.example/board?q=x,,http://[2001:db8::10]:3000'
        )
      ).toEqual([
        'http://board.example',
        'https://nas.example',
        'http://[2001:db8::10]:3000',
      ]);
      expect(parseAllowedOrigins('')).toEqual([]);
      expect(parseAllowedOrigins(undefined)).toEqual(['http://localhost:3000']);
    });

    it.each([
      '*',
      'board.example',
      'board.example:3000',
      'https://*.example',
      'ftp://board.example',
      'http://',
    ])('stops the start on "%s"', async value => {
      process.env.CORS_ORIGINS = `http://localhost:3000,${value}`;
      const broken = await createApp();
      try {
        expect(() => configureApp(broken)).toThrow(
          `Invalid CORS_ORIGINS ${JSON.stringify(value)}`
        );
      } finally {
        restoreOrigins();
        await broken.close();
      }
    });
  });
});
