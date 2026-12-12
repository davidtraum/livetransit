// Secrets are not in wrangler.jsonc, so `wrangler types` does not know them (see the note there).
interface Env {
  /** TypeSafe API key for Jev, checks chat names and messages; without it the chat posts nothing. */
  TYPESAFE_API_KEY?: string
}
