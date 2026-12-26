import { describe, expect, it } from 'vitest';
import {
  MAX_CHAT_LENGTH,
  MAX_TITLE_LENGTH,
  PREVIEW,
  parseClientMessage,
} from '../../shared/protocol.ts';

const parse = (v: unknown) => parseClientMessage(JSON.stringify(v));
const pixels = Buffer.alloc(PREVIEW.width * PREVIEW.height * 3, 7).toString('base64');
const profile = { langs: ['mfe'], interests: ['music'] };

describe('parseClientMessage', () => {
  it('accepts a hello and drops anything it does not know', () => {
    expect(
      parse({ t: 'hello', adult: true, profile: { ...profile, name: 'x' }, extra: 1 }),
    ).toEqual({ t: 'hello', adult: true, profile });
  });

  it('takes a region from the list and ignores any other', () => {
    const hello = (region: unknown) =>
      parse({ t: 'hello', adult: true, profile: { ...profile, region } });
    expect(hello('south-east')).toMatchObject({ profile: { region: 'south-east' } });
    for (const region of ['Curepipe', '-20.316,57.525', 5]) {
      expect(hello(region)).toEqual({ t: 'hello', adult: true, profile });
    }
  });

  it('takes a preview of exactly the right size', () => {
    expect(parse({ t: 'preview', match: 'm', pixels })).toEqual({
      t: 'preview',
      match: 'm',
      pixels,
    });
  });

  it.each([
    ['a bigger preview', { t: 'preview', match: 'm', pixels: `${pixels}AAAA` }],
    ['a smaller preview', { t: 'preview', match: 'm', pixels: pixels.slice(4) }],
    ['a preview that is not base64', { t: 'preview', match: 'm', pixels: `<${pixels.slice(1)}` }],
    ['no adult confirmation', { t: 'hello', profile }],
    ['adult is not exactly true', { t: 'hello', adult: 'yes', profile }],
    ['no language', { t: 'hello', adult: true, profile: { langs: [], interests: [] } }],
    ['unknown language', { t: 'hello', adult: true, profile: { langs: ['xx'], interests: [] } }],
    ['unknown type', { t: 'admin' }],
    ['empty chat', { t: 'chat', match: 'm', text: '   ' }],
    ['long chat', { t: 'chat', match: 'm', text: 'a'.repeat(MAX_CHAT_LENGTH + 1) }],
    ['unknown report reason', { t: 'report', match: 'm', reason: 'bored' }],
    ['huge sdp', { t: 'signal', match: 'm', signal: { kind: 'offer', sdp: 'a'.repeat(40_000) } }],
    ['a broadcast without a title', { t: 'live-start', title: ' ' }],
    ['a long title', { t: 'live-start', title: 'a'.repeat(MAX_TITLE_LENGTH + 1) }],
    ['watching nothing', { t: 'live-watch' }],
    ['empty room chat', { t: 'space-chat', space: 's', text: ' ' }],
    ['a room report about nobody', { t: 'space-report', space: 's', reason: 'spam' }],
    ['a room report without a reason', { t: 'space-report', space: 's', member: 'm' }],
    ['a room block about nobody', { t: 'space-block', space: 's' }],
    ['a one-to-one message aimed at a room', { t: 'chat', space: 's', text: 'hi' }],
    ['an array', []],
    ['null', null],
  ])('rejects %s', (_, value) => {
    expect(parse(value)).toBeNull();
  });

  it('accepts room and broadcast messages, trimmed', () => {
    expect(parse({ t: 'group', extra: 1 })).toEqual({ t: 'group' });
    expect(parse({ t: 'live-start', title: ' Sega ' })).toEqual({ t: 'live-start', title: 'Sega' });
    expect(
      parse({ t: 'space-report', space: 's', member: 'm', reason: 'hate', details: ' x ' }),
    ).toEqual({ t: 'space-report', space: 's', member: 'm', reason: 'hate', details: 'x' });
  });

  it('rejects text that is not JSON', () => {
    expect(parseClientMessage('{')).toBeNull();
  });
});
