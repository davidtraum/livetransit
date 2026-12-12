/** Stand-in for the `cloudflare:workers` runtime module, so tests can import the worker. */
export class DurableObject<E = unknown> {
  constructor(
    protected ctx: unknown,
    protected env: E,
  ) {}
}
