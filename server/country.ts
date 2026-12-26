import { readFile } from 'node:fs/promises';
import { Reader, type Response } from 'mmdb-lib';
import type { Origin, Region } from '../shared/protocol.ts';

/** The two-letter country of an address, or null if it is private or unknown. */
export type CountryOf = (ip: string) => string | null;

const DATABASE = '../node_modules/@ip-location-db/dbip-country-mmdb/dbip-country.mmdb';

/** Looks addresses up in a file on this machine, so they are never sent to anyone. */
export async function loadCountries(): Promise<CountryOf> {
  const file = await readFile(new URL(DATABASE, import.meta.url));
  const reader = new Reader<Response & { country_code?: string }>(file);
  return (ip) => {
    try {
      // clientIp() keeps only the first half of an IPv6 address.
      const address = ip.includes(':') && !ip.includes('::') ? `${ip}::` : ip;
      return reader.get(address)?.country_code ?? null;
    } catch {
      return null;
    }
  };
}

/**
 * What to tell other people. A region counts only in Mauritius. Without a country, as on a
 * home network, we take the browser's word for it.
 */
export function originOf(country: string | null, region: Region | undefined): Origin | null {
  if (region && (country === 'MU' || country === null)) return { country: 'MU', region };
  return country ? { country } : null;
}
