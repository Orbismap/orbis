// Detailed 3D models (glTF) for the most common aircraft types. Where there is no model of its own for a variant, a similar
// one is scaled to the real length of the type; types without a model keep the simple procedural one (models.ts). The files live in the assets
// bucket (`models/aircraft/*.glb`) and are normalised: y up, nose towards +z, x centred, wheels at y = 0, in metres.
// The seed below keeps the app working offline / before the bucket registry loads; new models can be added by dropping
// them into the bucket and extending `models/aircraft/registry-v2.json` (no code change, no redeploy). Older versions of the app read
// `registry.json`; they cannot draw the vertex colours of the newer models, so that file keeps the old ones.
export interface GlbSpec {
  file: string;
  /** length of the model in metres (as built into the file) */
  length: number;
  /** painted like the real aircraft: keeps its own colours instead of the one of its kind (military) or altitude */
  livery?: boolean;
}

interface RegistryFile {
  models: Record<string, GlbSpec>;
  types: Record<string, [string, number]>;
}

// ---- seed (also serves as the offline fallback) ----
const SEED_MODELS: Record<string, GlbSpec> = {
  // FlightGear models published by Flightradar24 (GPLv2), built by scripts/build-aircraft-models.py without simplifying them
  'fg-a318': { file: 'fg-a318.glb', length: 31.71 },
  'fg-a319': { file: 'fg-a319.glb', length: 33.89 },
  'fg-a320': { file: 'fg-a320.glb', length: 38.27 },
  'fg-a321': { file: 'fg-a321.glb', length: 44.52 },
  'fg-a332': { file: 'fg-a332.glb', length: 58.36 },
  'fg-a333': { file: 'fg-a333.glb', length: 63.05 },
  'fg-a343': { file: 'fg-a343.glb', length: 63.77 },
  'fg-a346': { file: 'fg-a346.glb', length: 77.12 },
  'fg-a359': { file: 'fg-a359.glb', length: 67.02 },
  'fg-a380': { file: 'fg-a380.glb', length: 72.68 },
  'fg-b737': { file: 'fg-b737.glb', length: 34.93 },
  'fg-b738': { file: 'fg-b738.glb', length: 39.42 },
  'fg-b739': { file: 'fg-b739.glb', length: 40.62 },
  'fg-b744': { file: 'fg-b744.glb', length: 70.94 },
  'fg-b748': { file: 'fg-b748.glb', length: 76.55 },
  'fg-b752': { file: 'fg-b752.glb', length: 46.34 },
  'fg-b753': { file: 'fg-b753.glb', length: 53.45 },
  'fg-b762': { file: 'fg-b762.glb', length: 50.37 },
  'fg-b763': { file: 'fg-b763.glb', length: 54.94 },
  'fg-b764': { file: 'fg-b764.glb', length: 61.06 },
  'fg-b772': { file: 'fg-b772.glb', length: 64.43 },
  'fg-b773': { file: 'fg-b773.glb', length: 74.38 },
  'fg-b788': { file: 'fg-b788.glb', length: 56.68 },
  // its fuselage has the right length, but the tailplane reaches 3 m further back than it should
  'fg-b789': { file: 'fg-b789.glb', length: 62.8 },
  'fg-bae146': { file: 'fg-bae146.glb', length: 28.31 },
  'fg-citation': { file: 'fg-citation.glb', length: 14.48 },
  'fg-crj700': { file: 'fg-crj700.glb', length: 32.46 },
  'fg-crj900': { file: 'fg-crj900.glb', length: 36.36 },
  'fg-cs100': { file: 'fg-cs100.glb', length: 35.02 },
  'fg-cs300': { file: 'fg-cs300.glb', length: 38.17 },
  'fg-e170': { file: 'fg-e170.glb', length: 29.8 },
  'fg-e190': { file: 'fg-e190.glb', length: 35.83 },
  'fg-pa28': { file: 'fg-pa28.glb', length: 7.15 },
  'fg-q400': { file: 'fg-q400.glb', length: 32.59 },
  // military aircraft in their own paint: FlightGear models (GPL) built by scripts/build-military-models.py, and own ones (A400M, C-17) by scripts/build-own-aircraft.py
  'mil-eurofighter': { file: 'mil-eurofighter.glb', length: 15.96, livery: true },
  'mil-tornado': { file: 'mil-tornado.glb', length: 16.72, livery: true },
  'mil-f15': { file: 'mil-f15.glb', length: 19.43, livery: true },
  'mil-f16': { file: 'mil-f16.glb', length: 15.06, livery: true },
  'mil-f18': { file: 'mil-f18.glb', length: 17.07, livery: true },
  'mil-f22': { file: 'mil-f22.glb', length: 18.92, livery: true },
  'mil-f35b': { file: 'mil-f35b.glb', length: 15.6, livery: true },
  'mil-a10': { file: 'mil-a10.glb', length: 16.26, livery: true },
  'mil-gripen': { file: 'mil-gripen.glb', length: 14.1, livery: true },
  'mil-mirage2000': { file: 'mil-mirage2000.glb', length: 14.36, livery: true },
  'mil-b1b': { file: 'mil-b1b.glb', length: 44.5, livery: true },
  'mil-b2': { file: 'mil-b2.glb', length: 21.03, livery: true },
  'mil-c130': { file: 'mil-c130.glb', length: 29.79, livery: true },
  'mil-il76': { file: 'mil-il76.glb', length: 46.59, livery: true },
  'mil-kc135': { file: 'mil-kc135.glb', length: 41.53, livery: true },
  'mil-e3': { file: 'mil-e3.glb', length: 46.61, livery: true },
  'mil-p3': { file: 'mil-p3.glb', length: 35.61, livery: true },
  'mil-atlantic': { file: 'mil-atlantic.glb', length: 31.75, livery: true },
  'mil-e2': { file: 'mil-e2.glb', length: 17.54, livery: true },
  'mil-mq9': { file: 'mil-mq9.glb', length: 11, livery: true },
  'mil-cn235': { file: 'mil-cn235.glb', length: 21.4, livery: true },
  'mil-pc7': { file: 'mil-pc7.glb', length: 9.78, livery: true },
  'mil-pc21': { file: 'mil-pc21.glb', length: 11.23, livery: true },
  'mil-t6': { file: 'mil-t6.glb', length: 10.16, livery: true },
  'mil-mb339': { file: 'mil-mb339.glb', length: 10.97, livery: true },
  'mil-sf260': { file: 'mil-sf260.glb', length: 7.1, livery: true },
  'mil-hawk': { file: 'mil-hawk.glb', length: 11.85, livery: true },
  'mil-alphajet': { file: 'mil-alphajet.glb', length: 12.26, livery: true },
  'mil-t38': { file: 'mil-t38.glb', length: 14.14, livery: true },
  'mil-a400m': { file: 'mil-a400m.glb', length: 45.1, livery: true },
  'mil-c17': { file: 'mil-c17.glb', length: 53.04, livery: true },
  // others, see CREDITS-v2.json
  a320neo: { file: 'a320neo.glb', length: 37.57 },
  erj135: { file: 'erj135.glb', length: 26.4 },
  atr72: { file: 'atr72.glb', length: 27.2 },
  'cessna-172': { file: 'cessna-172.glb', length: 8.28 },
  pc12: { file: 'pc12.glb', length: 14.4 },
};

const SEED_TYPES: Record<string, [string, number]> = {
  // the old A320neo has the engines and wing tips of the neo
  A318: ['fg-a318', 31.4], A319: ['fg-a319', 33.8], A19N: ['fg-a319', 33.8], A320: ['fg-a320', 37.57], A20N: ['a320neo', 37.57], A321: ['fg-a321', 44.5], A21N: ['fg-a321', 44.5],
  BCS1: ['fg-cs100', 35], BCS3: ['fg-cs300', 38.7],
  A332: ['fg-a332', 58.8], A338: ['fg-a332', 58.8], A333: ['fg-a333', 63.7], A339: ['fg-a333', 63.7],
  A342: ['fg-a343', 59.4], A343: ['fg-a343', 63.7], A345: ['fg-a346', 67.9], A346: ['fg-a346', 75.4],
  A359: ['fg-a359', 66.8], A35K: ['fg-a359', 73.8], A388: ['fg-a380', 72.7],
  // the 737-600 model of the source has the length of a 737-800
  B736: ['fg-b737', 31.2], B737: ['fg-b737', 33.6], B37M: ['fg-b737', 35.6], B738: ['fg-b738', 39.5], B38M: ['fg-b738', 39.5], B739: ['fg-b739', 42.1], B39M: ['fg-b739', 42.2],
  B742: ['fg-b744', 70.7], B743: ['fg-b744', 70.7], B744: ['fg-b744', 70.7], B748: ['fg-b748', 76.3],
  B752: ['fg-b752', 47.3], B753: ['fg-b753', 54.4], B762: ['fg-b762', 48.5], B763: ['fg-b763', 54.9], B764: ['fg-b764', 61.4],
  B772: ['fg-b772', 63.7], B77L: ['fg-b772', 63.7], B773: ['fg-b773', 73.9], B77W: ['fg-b773', 73.9],
  B788: ['fg-b788', 56.7], B789: ['fg-b789', 62.8], B78X: ['fg-b789', 68.3],
  E170: ['fg-e170', 29.9], E75S: ['fg-e170', 31.68], E75L: ['fg-e170', 31.68], E190: ['fg-e190', 36.2], E195: ['fg-e190', 38.65], E290: ['fg-e190', 36.2], E295: ['fg-e190', 41.5],
  CRJ1: ['fg-crj700', 26.8], CRJ2: ['fg-crj700', 26.8], CRJ7: ['fg-crj700', 32.5], CRJ9: ['fg-crj900', 36.2], CRJX: ['fg-crj900', 39.1],
  B461: ['fg-bae146', 26.2], B462: ['fg-bae146', 28.6], B463: ['fg-bae146', 31], RJ70: ['fg-bae146', 26.2], RJ85: ['fg-bae146', 28.6], RJ1H: ['fg-bae146', 31],
  C550: ['fg-citation', 14.4], C551: ['fg-citation', 14.4],
  E135: ['erj135', 26.3], E145: ['erj135', 29.9], E45X: ['erj135', 29.9],
  AT72: ['atr72', 27.2], AT73: ['atr72', 27.2], AT75: ['atr72', 27.2], AT76: ['atr72', 27.2], AT45: ['atr72', 22.7], AT46: ['atr72', 22.7],
  DH8D: ['fg-q400', 32.8], DH8C: ['fg-q400', 25.7], DH8B: ['fg-q400', 22.3], DH8A: ['fg-q400', 22.3],
  P28A: ['fg-pa28', 7.2], P28B: ['fg-pa28', 7.2], P28R: ['fg-pa28', 7.5], P28T: ['fg-pa28', 7.6], PA28: ['fg-pa28', 7.2],
  C150: ['cessna-172', 7], C152: ['cessna-172', 7.3], C172: ['cessna-172', 8.28], C72R: ['cessna-172', 8.28], C182: ['cessna-172', 8.8],
  PC12: ['pc12', 14.4],
  // military; a C-130J-30 is longer, but stretching it would make its wings too long as well
  EUFI: ['mil-eurofighter', 15.96], TOR: ['mil-tornado', 16.72], F15: ['mil-f15', 19.43], F16: ['mil-f16', 15.06], F18H: ['mil-f18', 17.07], F22: ['mil-f22', 18.92], F35: ['mil-f35b', 15.6],
  A10: ['mil-a10', 16.26], SB39: ['mil-gripen', 14.1], MIR2: ['mil-mirage2000', 14.36], B1: ['mil-b1b', 44.5], B2: ['mil-b2', 21.03],
  A400: ['mil-a400m', 45.1], C17: ['mil-c17', 53.04], C130: ['mil-c130', 29.79], C30J: ['mil-c130', 29.79], IL76: ['mil-il76', 46.59], CN35: ['mil-cn235', 21.4], C295: ['mil-cn235', 24.5],
  K35E: ['mil-kc135', 41.53], K35R: ['mil-kc135', 41.53], R135: ['mil-kc135', 41.53], E3TF: ['mil-e3', 46.61], E3CF: ['mil-e3', 46.61], P3: ['mil-p3', 35.61], ATLA: ['mil-atlantic', 31.75], E2: ['mil-e2', 17.54], Q9: ['mil-mq9', 11],
  PC7: ['mil-pc7', 9.78], PC21: ['mil-pc21', 11.23], TEX2: ['mil-t6', 10.16], M339: ['mil-mb339', 10.97], F260: ['mil-sf260', 7.1], HAWK: ['mil-hawk', 11.85], AJET: ['mil-alphajet', 12.26], T38: ['mil-t38', 14.14],
};

// ---- mutable registries (seeded, augmented by the bucket registry) ----
export const GLB_MODELS: Record<string, GlbSpec> = { ...SEED_MODELS };
export const TYPE_MODEL: Record<string, [string, number]> = { ...SEED_TYPES };

let loaded = false;
let inflight: Promise<void> | undefined;

export function loadAircraftRegistry(): Promise<void> {
  if (loaded) return Promise.resolve();
  if (inflight) return inflight;
  inflight = (async () => {
    try {
      const base = (import.meta.env?.VITE_ASSETS_BASE && String(import.meta.env.VITE_ASSETS_BASE).trim()) || 'https://orbis-assets.maltee.dev/';
      const root = base.endsWith('/') ? base : base + '/';
      const res = await fetch(root + 'models/aircraft/registry-v2.json');
      if (!res.ok) return;
      const data = (await res.json()) as RegistryFile;
      if (data?.models) Object.assign(GLB_MODELS, data.models);
      if (data?.types) Object.assign(TYPE_MODEL, data.types);
      loaded = true;
    } catch {
      // offline / not uploaded yet: keep seed
    } finally {
      inflight = undefined;
    }
  })();
  return inflight;
}

// kick off loading as soon as the module is imported (browser only)
if (typeof window !== 'undefined') void loadAircraftRegistry();

/** The model for an ICAO type, the type's real length (m) and how much to stretch the model to it; undefined: no detailed model. */
export function glbFor(type: string | undefined): { id: string; length: number; factor: number; livery: boolean } | undefined {
  const t = type && TYPE_MODEL[type];
  if (!t) return undefined;
  const spec = GLB_MODELS[t[0]];
  if (!spec) return undefined;
  return { id: t[0], length: t[1], factor: t[1] / spec.length, livery: !!spec.livery };
}