// Keyless Google sign-in shared by the backend's Google features (Postfach,
// Dokumente). A service account with domain-wide delegation acts as the
// Workspace user (info@ by default). It signs in through Workload Identity
// Federation: Vercel's OIDC token → Google federated token → the service
// account signs a delegated JWT → access token for the requested scope.
// No key exists anywhere. Each scope must be allowed for the service account's
// client ID in the Google Admin console (Domainweite Delegierung).
import { getVercelOidcToken } from '@vercel/oidc';

const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const STS_URL = 'https://sts.googleapis.com/v1/token';
const IAM_URL = 'https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts';

const SERVICE_ACCOUNT = process.env.GMAIL_SERVICE_ACCOUNT;
const WORKLOAD_PROVIDER = process.env.GMAIL_WORKLOAD_PROVIDER;
export const WORKSPACE_USER = process.env.GMAIL_MAILBOX_USER ?? 'info@swallowsrose.com';

export const googleConfigured = !!(SERVICE_ACCOUNT && WORKLOAD_PROVIDER);

/** Thrown when Google refuses the delegated scope (not allowed in the Admin console yet). */
export class GoogleScopeError extends Error {}

const cache = new Map<string, { value: string; expiresAt: number }>();

async function postJson<T>(url: string, body: object, bearer?: string): Promise<T> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}) },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`Google-Anmeldung fehlgeschlagen: ${url} (${res.status}) ${await res.text()}`);
  return (await res.json()) as T;
}

export async function googleAccessToken(scope: string) {
  const hit = cache.get(scope);
  if (hit && hit.expiresAt > Date.now() + 60_000) return hit.value;

  const federated = await postJson<{ access_token: string }>(STS_URL, {
    audience: `//iam.googleapis.com/${WORKLOAD_PROVIDER}`,
    grantType: 'urn:ietf:params:oauth:grant-type:token-exchange',
    requestedTokenType: 'urn:ietf:params:oauth:token-type:access_token',
    scope: 'https://www.googleapis.com/auth/cloud-platform',
    subjectTokenType: 'urn:ietf:params:oauth:token-type:jwt',
    subjectToken: await getVercelOidcToken(),
  });

  const now = Math.floor(Date.now() / 1000);
  const { signedJwt } = await postJson<{ signedJwt: string }>(
    `${IAM_URL}/${SERVICE_ACCOUNT}:signJwt`,
    {
      payload: JSON.stringify({
        iss: SERVICE_ACCOUNT,
        sub: WORKSPACE_USER,
        scope,
        aud: TOKEN_URL,
        iat: now,
        exp: now + 3600,
      }),
    },
    federated.access_token,
  );

  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: signedJwt,
    }),
  });
  if (!res.ok) {
    const text = await res.text();
    // unauthorized_client = this scope isn't delegated to the service account yet.
    if (res.status === 401 || /unauthorized_client/.test(text)) {
      throw new GoogleScopeError(`Scope nicht freigegeben: ${scope}`);
    }
    throw new Error(`Google-Anmeldung fehlgeschlagen (${res.status}) ${text}`);
  }
  const data = (await res.json()) as { access_token: string; expires_in: number };
  cache.set(scope, { value: data.access_token, expiresAt: Date.now() + data.expires_in * 1000 });
  return data.access_token;
}
