/**
 * Genre-based default settings configuration.
 * These settings are applied automatically when a song's genre matches.
 * Users can still manually override these settings.
 */
export interface GenreSettings {
  ripples: boolean;
  bassThump: boolean;
}

export const GENRE_SETTINGS: Record<string, GenreSettings> = {
  // Classical/Neoclassical genres - no bass thump, no ripples
  classical: { ripples: false, bassThump: false },
  neoclassical: { ripples: false, bassThump: false },
  "neoclassical darkwave": { ripples: false, bassThump: false },
  opera: { ripples: false, bassThump: false },
  "classical performance": { ripples: false, bassThump: false },
  
  // Acoustic - no bass thump, no ripples
  acoustic: { ripples: false, bassThump: false },
  "acoustic pop": { ripples: false, bassThump: false },
  "acoustic rock": { ripples: false, bassThump: false },
  
  // Jazz - no bass thump, no ripples
  jazz: { ripples: false, bassThump: false },
  "jazz fusion": { ripples: false, bassThump: false },
  "smooth jazz": { ripples: false, bassThump: false },
  bebop: { ripples: false, bassThump: false },
  swing: { ripples: false, bassThump: false },
  
  // Piano - no bass thump, no ripples
  piano: { ripples: false, bassThump: false },
  "piano rock": { ripples: false, bassThump: false },
  
  // New Age
  "new age": { ripples: false, bassThump: false },
  newage: { ripples: false, bassThump: false },
  
  // Folk - no ripples
  folk: { ripples: false, bassThump: false },
  "folk rock": { ripples: false, bassThump: false },
  "indie folk": { ripples: false, bassThump: false },
  
  // Ambient/Electronic - no ripples
  ambient: { ripples: false, bassThump: false },
  "ambient pop": { ripples: false, bassThump: false },
  
  // Electronic/Dance - no ripples, bass thump enabled
  electronic: { ripples: false, bassThump: true },
  edm: { ripples: false, bassThump: true },
  house: { ripples: false, bassThump: true },
  techno: { ripples: false, bassThump: true },
  trance: { ripples: false, bassThump: true },
  dubstep: { ripples: false, bassThump: true },
  "drum and bass": { ripples: false, bassThump: true },
  
  // Rock/Metal - no ripples, bass thump enabled
  rock: { ripples: false, bassThump: true },
  "hard rock": { ripples: false, bassThump: true },
  metal: { ripples: false, bassThump: true },
  "heavy metal": { ripples: false, bassThump: true },
  punk: { ripples: false, bassThump: true },
  
  // Hip-Hop/Rap - no ripples, bass thump enabled
  hip: { ripples: false, bassThump: true },
  "hip hop": { ripples: false, bassThump: true },
  rap: { ripples: false, bassThump: true },
  trap: { ripples: false, bassThump: true },
  
  // Pop - no ripples, bass thump enabled
  pop: { ripples: false, bassThump: true },
  "dance pop": { ripples: false, bassThump: true },
  "electro pop": { ripples: false, bassThump: true },
  
  // R&B/Soul - no ripples, bass thump enabled
  "r&b": { ripples: false, bassThump: true },
  soul: { ripples: false, bassThump: true },
  funk: { ripples: false, bassThump: true },
};

/**
 * Get default settings for a given genre.
 * Returns null if no specific settings are defined for the genre.
 */
export function getGenreSettings(genres: string[]): GenreSettings | null {
  if (!genres || genres.length === 0) {
    return null;
  }

  // Normalize genres to lowercase for matching
  const normalizedGenres = genres.map((g) => g.toLowerCase().trim());

  // Check for exact matches first
  for (const genre of normalizedGenres) {
    if (GENRE_SETTINGS[genre]) {
      console.log(`[Genre Settings] Exact match found: "${genre}"`);
      return GENRE_SETTINGS[genre];
    }
  }

  // Check for partial matches (e.g., "jazz fusion" contains "jazz")
  for (const genre of normalizedGenres) {
    for (const [key, settings] of Object.entries(GENRE_SETTINGS)) {
      // Check if genre contains key or key contains genre
      if (genre.includes(key) || key.includes(genre)) {
        console.log(`[Genre Settings] Partial match: "${genre}" matches "${key}"`);
        return settings;
      }
    }
  }

  console.log(`[Genre Settings] No match found for genres:`, normalizedGenres);
  return null;
}

/**
 * Default settings when no genre match is found.
 */
export const DEFAULT_SETTINGS: GenreSettings = {
  ripples: false,
  bassThump: false,
};

