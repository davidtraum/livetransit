// Secrets are not in wrangler.jsonc, so `wrangler types` does not know them (see the note there).
interface Env {
  /** TypeSafe API key for Jev, checks chat names and messages; without it nothing is checked. */
  TYPESAFE_API_KEY?: string
  /** DB API Marketplace (Timetables API), for tracks of regional trains and S-Bahn; without both no tracks from DB. */
  DB_CLIENT_ID?: string
  DB_API_KEY?: string
}
