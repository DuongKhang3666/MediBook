// Liveness probe for the web container (does not call the API).
export function GET() {
  return Response.json({ status: 'ok' });
}
