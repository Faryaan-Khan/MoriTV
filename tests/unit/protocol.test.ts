import { describe, expect, it } from 'vitest';
import { MAX_CHAT_LENGTH, parseClientMessage } from '../../shared/protocol.ts';

const parse = (v: unknown) => parseClientMessage(JSON.stringify(v));
const profile = { langs: ['mfe'], interests: ['music'] };

describe('parseClientMessage', () => {
  it('accepts a hello and drops anything it does not know', () => {
    expect(
      parse({ t: 'hello', adult: true, profile: { ...profile, name: 'x' }, extra: 1 }),
    ).toEqual({ t: 'hello', adult: true, profile });
  });

  it.each([
    ['no adult confirmation', { t: 'hello', profile }],
    ['adult is not exactly true', { t: 'hello', adult: 'yes', profile }],
    ['no language', { t: 'hello', adult: true, profile: { langs: [], interests: [] } }],
    ['unknown language', { t: 'hello', adult: true, profile: { langs: ['xx'], interests: [] } }],
    ['unknown type', { t: 'admin' }],
    ['empty chat', { t: 'chat', match: 'm', text: '   ' }],
    ['long chat', { t: 'chat', match: 'm', text: 'a'.repeat(MAX_CHAT_LENGTH + 1) }],
    ['unknown report reason', { t: 'report', match: 'm', reason: 'bored' }],
    ['huge sdp', { t: 'signal', match: 'm', signal: { kind: 'offer', sdp: 'a'.repeat(40_000) } }],
    ['an array', []],
    ['null', null],
  ])('rejects %s', (_, value) => {
    expect(parse(value)).toBeNull();
  });

  it('rejects text that is not JSON', () => {
    expect(parseClientMessage('{')).toBeNull();
  });
});
