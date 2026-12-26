import { describe, expect, it } from 'vitest';
import { regionAt } from '../../web/src/region.ts';

describe('regionAt', () => {
  it.each([
    ['Pereybère', -19.995, 57.59, 'north'],
    ['Roches Noires', -20.115, 57.715, 'north-east'],
    ['Palmar', -20.21, 57.79, 'east'],
    ['Blue Bay', -20.445, 57.715, 'south-east'],
    ['Surinam', -20.51, 57.505, 'south'],
    ['La Gaulette', -20.427, 57.36, 'south-west'],
    ['Albion', -20.21, 57.405, 'west'],
    ['Caudan, Port Louis', -20.161, 57.498, 'north-west'],
    ['Phoenix', -20.285, 57.5, 'centre'],
    ['Port Mathurin', -19.683, 63.42, 'rodrigues'],
  ])('puts %s in the %s %s', (_, lat, lon, region) => {
    expect(regionAt(lat, lon)).toBe(region);
  });

  it.each([
    ['Saint-Denis, Réunion', -20.88, 55.45],
    ['Paris', 48.857, 2.352],
    ['Agaléga, where too few people live to name it', -10.4, 56.6],
  ])('names no area for %s', (_, lat, lon) => {
    expect(regionAt(lat, lon)).toBeNull();
  });
});
