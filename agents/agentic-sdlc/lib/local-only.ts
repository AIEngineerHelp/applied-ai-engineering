// The decision endpoints write into runs/ on this machine, so they answer only local requests.
export function isLocal(request: Request): boolean {
  const host = new URL(request.url).hostname;
  return host === "127.0.0.1" || host === "localhost" || host === "::1" || host === "[::1]";
}
