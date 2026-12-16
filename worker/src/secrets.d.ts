// Secrets are not in wrangler.jsonc, so `wrangler types` does not know them (see the note there).
interface Env {
  /** TypeSafe API key for Jev, checks chat names and messages; without it nothing is checked. */
  TYPESAFE_API_KEY?: string
  /** DB API Marketplace (OpenBoards, StaDa, FaSta): tracks of regional trains and S-Bahn, station facilities; without both nothing from DB. */
  DB_CLIENT_ID?: string
  DB_API_KEY?: string
  /** Service account (JSON key) of the Firebase project: push notifications to the apps; without it none are sent. */
  FCM_SERVICE_ACCOUNT?: string
}
