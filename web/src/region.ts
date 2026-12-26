import type { Region } from '../../shared/protocol.ts';

/**
 * Towns and villages, each with the part of the country people there would say they live in.
 * The nearest one decides, which follows the island better than straight lines on a map.
 */
const TOWNS: [lat: number, lon: number, region: Region][] = [
  [-19.985, 57.615, 'north'], // Cap Malheureux
  [-20.013, 57.58, 'north'], // Grand Baie
  [-20.058, 57.55, 'north'], // Triolet
  [-20.033, 57.625, 'north'], // Goodlands
  [-20.105, 57.575, 'north'], // Pamplemousses
  [-20.06, 57.69, 'north-east'], // Poudre d'Or
  [-20.105, 57.665, 'north-east'], // Rivière du Rempart
  [-20.137, 57.725, 'north-east'], // Poste Lafayette
  [-20.19, 57.72, 'east'], // Centre de Flacq
  [-20.19, 57.775, 'east'], // Belle Mare
  [-20.255, 57.79, 'east'], // Trou d'Eau Douce
  [-20.22, 57.665, 'east'], // Bon Accueil
  [-20.272, 57.7, 'east'], // Bel Air
  [-20.345, 57.755, 'south-east'], // Grand Sable
  [-20.408, 57.705, 'south-east'], // Mahébourg
  [-20.4, 57.61, 'south-east'], // Rose Belle
  [-20.45, 57.685, 'south-east'], // Plaine Magnien
  [-20.5, 57.6, 'south'], // Rivière des Anguilles
  [-20.517, 57.517, 'south'], // Souillac
  [-20.44, 57.52, 'south'], // Grand Bois
  [-20.505, 57.44, 'south'], // Bel Ombre
  [-20.46, 57.33, 'south-west'], // Le Morne
  [-20.43, 57.37, 'south-west'], // Chamarel
  [-20.375, 57.365, 'west'], // Rivière Noire
  [-20.325, 57.375, 'west'], // Tamarin
  [-20.275, 57.37, 'west'], // Flic en Flac
  [-20.23, 57.405, 'west'], // Bambous
  [-20.162, 57.5, 'north-west'], // Port Louis
  [-20.205, 57.45, 'north-west'], // Petite Rivière
  [-20.12, 57.52, 'north-west'], // Baie du Tombeau
  [-20.235, 57.47, 'centre'], // Rose Hill
  [-20.265, 57.48, 'centre'], // Quatre Bornes
  [-20.3, 57.48, 'centre'], // Vacoas
  [-20.316, 57.525, 'centre'], // Curepipe
  [-20.22, 57.55, 'centre'], // Moka
  [-20.24, 57.6, 'centre'], // Quartier Militaire
  [-19.7, 63.42, 'rodrigues'],
  [-10.4, 56.6, 'agalega'],
];
/** Further than this from every one of them is not in Mauritius. */
const MAX_KM = 30;

/** A computer without Wi-Fi may only know roughly where it is. No area beats a wrong one. */
const MAX_ERROR_METRES = 10_000;

const KM_PER_DEGREE = 111.2;

/** Which part of the country a position is in, or null if it is somewhere else. */
export function regionAt(lat: number, lon: number): Region | null {
  let nearest: Region | null = null;
  let best = MAX_KM;
  for (const [townLat, townLon, region] of TOWNS) {
    const north = (lat - townLat) * KM_PER_DEGREE;
    const east = (lon - townLon) * KM_PER_DEGREE * Math.cos((lat * Math.PI) / 180);
    const km = Math.hypot(north, east);
    if (km < best) [nearest, best] = [region, km];
  }
  return nearest;
}

/** How long to hold up a chat for someone who leaves the browser's question unanswered. */
const PATIENCE_MS = 15_000;

let asked: Promise<Region | null> | null = null;

/**
 * Asks the browser where we are. The position goes no further than this function: only the
 * name of the area leaves it. Null if the person says no, or it cannot be found.
 */
export function findRegion(): Promise<Region | null> {
  asked ??= new Promise<Region | null>((resolve) => {
    navigator.geolocation.getCurrentPosition(
      ({ coords }) =>
        resolve(
          coords.accuracy <= MAX_ERROR_METRES ? regionAt(coords.latitude, coords.longitude) : null,
        ),
      () => resolve(null),
      { timeout: 10_000, maximumAge: 600_000 },
    );
  }).then((region) => {
    if (!region) asked = null; // Ask again next time.
    return region;
  });
  return asked;
}

export const notForever = (region: Promise<Region | null>): Promise<Region | null> =>
  Promise.race([region, new Promise<null>((resolve) => setTimeout(resolve, PATIENCE_MS, null))]);
