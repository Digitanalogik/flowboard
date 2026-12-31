import { parseTrustProxy } from '../src/configure-app';

describe('TRUST_PROXY', () => {
  it.each([
    [undefined, false],
    ['', false],
    ['false', false],
    ['0', 0],
    ['1', 1],
    ['2', 2],
    ['10', 10],
    ['192.0.2.3', ['192.0.2.3']],
    ['::1', ['::1']],
    [
      '192.0.2.0/24, 2001:db8::/32, ::1',
      ['192.0.2.0/24', '2001:db8::/32', '::1'],
    ],
    ['192.0.2.1/32,::1/128', ['192.0.2.1/32', '::1/128']],
  ] as const)('parses %p', (value, expected) => {
    expect(parseTrustProxy(value)).toEqual(expected);
  });

  it.each([
    'true',
    'loopback',
    '1e2',
    '-1',
    '1.5',
    '9007199254740992',
    ' ',
    '192.0.2.1,',
    '::1,invalid',
    '1.2.3.400',
    '::/0',
    '0.0.0.0/0',
    '127.0.0.1/33',
    '::1/129',
    '::1/-1',
    '::1/',
    '::1/64/64',
    '::1/1e2',
  ])('rejects %p with the setting and value', value => {
    expect(() => parseTrustProxy(value)).toThrow('TRUST_PROXY');
    expect(() => parseTrustProxy(value)).toThrow(value);
  });
});
