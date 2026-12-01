import { generateKeyPairSync, KeyObject, sign } from 'node:crypto';
import { APIGatewayProxyEventV2 } from 'aws-lambda';
import { acceptedClients, cognitoVerifier, resolveUserId } from '../../src/utils/handler';

const KOMPARO = { userPoolId: 'eu-west-3_AbCdEfGhI', clientId: 'a1b2c3d4e5f6g7h8i9j0k1l2m3' };
const KADDIE = { userPoolId: 'eu-west-3_ZyXwVuTsR', clientId: 'z9y8x7w6v5u4t3s2r1q0p9o8n7' };
const ENV = ['COGNITO_USER_POOL_ID', 'COGNITO_CLIENT_ID', 'COGNITO_EXTRA_CLIENTS', 'ALLOW_DEV_USER_HEADER'] as const;
const saved = Object.fromEntries(ENV.map((k) => [k, process.env[k]]));

const b64 = (v: object | Buffer) => Buffer.from(Buffer.isBuffer(v) ? v : JSON.stringify(v)).toString('base64url');
const event = (token?: string) => ({ headers: token ? { authorization: `Bearer ${token}` } : {} }) as unknown as APIGatewayProxyEventV2;

/** Jeton d'accès Cognito signé en RS256 avec la clé `key` (kid `kid-1`). */
function accessToken(key: KeyObject, claims: { pool: string; client: string; sub?: string; exp?: number; use?: string }): string {
  const header = b64({ alg: 'RS256', kid: 'kid-1', typ: 'JWT' });
  const payload = b64({
    sub: claims.sub ?? 'user-1',
    iss: `https://cognito-idp.eu-west-3.amazonaws.com/${claims.pool}`,
    client_id: claims.client,
    token_use: claims.use ?? 'access',
    scope: 'openid',
    exp: claims.exp ?? Math.floor(Date.now() / 1000) + 3600,
    iat: Math.floor(Date.now() / 1000) - 10,
  });
  const signature = sign('RSA-SHA256', Buffer.from(`${header}.${payload}`), key);
  return `${header}.${payload}.${b64(signature)}`;
}

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const { privateKey: otherKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwks = { keys: [{ ...(publicKey.export({ format: 'jwk' }) as object), kid: 'kid-1', alg: 'RS256', use: 'sig' }] };

function configure(extra?: string) {
  process.env.COGNITO_USER_POOL_ID = KOMPARO.userPoolId;
  process.env.COGNITO_CLIENT_ID = KOMPARO.clientId;
  if (extra === undefined) delete process.env.COGNITO_EXTRA_CLIENTS;
  else process.env.COGNITO_EXTRA_CLIENTS = extra;
  process.env.ALLOW_DEV_USER_HEADER = 'false';
  const verifier = cognitoVerifier()!;
  for (const { userPoolId } of acceptedClients()) verifier.cacheJwks(jwks, userPoolId);
}

afterEach(() => {
  for (const k of ENV) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
});

describe('couples pool/client acceptés', () => {
  it('Komparo d’abord, puis les clients supplémentaires, sans doublon ni entrée mal formée', () => {
    expect(acceptedClients({ COGNITO_USER_POOL_ID: KOMPARO.userPoolId, COGNITO_CLIENT_ID: KOMPARO.clientId } as any)).toEqual([KOMPARO]);
    const env = {
      COGNITO_USER_POOL_ID: KOMPARO.userPoolId,
      COGNITO_CLIENT_ID: KOMPARO.clientId,
      COGNITO_EXTRA_CLIENTS: ` ${KADDIE.userPoolId}:${KADDIE.clientId} , ${KOMPARO.userPoolId}:${KOMPARO.clientId}, n-importe-quoi, :, eu-west-3_X:court`,
    };
    expect(acceptedClients(env as any)).toEqual([KOMPARO, KADDIE]);
  });

  it('aucun couple : pas de vérificateur', () => {
    expect(acceptedClients({} as any)).toEqual([]);
    expect(acceptedClients({ COGNITO_USER_POOL_ID: '', COGNITO_CLIENT_ID: '', COGNITO_EXTRA_CLIENTS: '' } as any)).toEqual([]);
  });

  it('un client supplémentaire seul est accepté même sans pool principal', () => {
    expect(acceptedClients({ COGNITO_EXTRA_CLIENTS: `${KADDIE.userPoolId}:${KADDIE.clientId}` } as any)).toEqual([KADDIE]);
  });
});

describe('vérification des jetons Cognito (signatures RSA réelles)', () => {
  it('accepte un jeton Komparo et un jeton Kaddie, et renvoie leur sub', async () => {
    configure(`${KADDIE.userPoolId}:${KADDIE.clientId}`);
    await expect(resolveUserId(event(accessToken(privateKey, { pool: KOMPARO.userPoolId, client: KOMPARO.clientId, sub: 'sub-komparo' })))).resolves.toBe('sub-komparo');
    await expect(resolveUserId(event(accessToken(privateKey, { pool: KADDIE.userPoolId, client: KADDIE.clientId, sub: 'sub-kaddie' })))).resolves.toBe('sub-kaddie');
  });

  it('refuse un jeton Kaddie quand Kaddie n’est pas configuré', async () => {
    configure();
    await expect(resolveUserId(event(accessToken(privateKey, { pool: KADDIE.userPoolId, client: KADDIE.clientId })))).rejects.toMatchObject({ statusCode: 401 });
  });

  it.each([
    ['mauvais client du bon pool', { pool: KADDIE.userPoolId, client: KOMPARO.clientId }],
    ['client Kaddie sur le pool Komparo', { pool: KOMPARO.userPoolId, client: KADDIE.clientId }],
    ['pool inconnu', { pool: 'eu-west-3_Inconnu00', client: KADDIE.clientId }],
    ['jeton expiré', { pool: KADDIE.userPoolId, client: KADDIE.clientId, exp: Math.floor(Date.now() / 1000) - 60 }],
    ['jeton d’identité (id) au lieu du jeton d’accès', { pool: KADDIE.userPoolId, client: KADDIE.clientId, use: 'id' }],
  ])('refuse : %s', async (_name, claims) => {
    configure(`${KADDIE.userPoolId}:${KADDIE.clientId}`);
    await expect(resolveUserId(event(accessToken(privateKey, claims)))).rejects.toMatchObject({ statusCode: 401, message: 'Jeton invalide ou expiré' });
  });

  it('refuse un jeton signé par une autre clé', async () => {
    configure(`${KADDIE.userPoolId}:${KADDIE.clientId}`);
    await expect(resolveUserId(event(accessToken(otherKey, { pool: KADDIE.userPoolId, client: KADDIE.clientId })))).rejects.toMatchObject({ statusCode: 401 });
  });

  it('refuse l’absence de jeton et un jeton mal formé', async () => {
    configure(`${KADDIE.userPoolId}:${KADDIE.clientId}`);
    await expect(resolveUserId(event())).rejects.toMatchObject({ statusCode: 401, message: 'Authentification requise' });
    await expect(resolveUserId(event('pas.un.jwt'))).rejects.toMatchObject({ statusCode: 401 });
  });
});
