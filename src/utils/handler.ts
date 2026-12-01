import { randomUUID } from 'node:crypto';
import { APIGatewayProxyEventV2, APIGatewayProxyStructuredResultV2 } from 'aws-lambda';
import { CognitoJwtVerifier } from 'aws-jwt-verify';
import { connectToDatabase } from '../config/db';
import { createLogger, Logger } from './logger';
import { error, success } from './response';
import { HttpError } from './validation';

export interface ApiContext {
  event: APIGatewayProxyEventV2;
  userId: string;
  /** Identifiant de corrélation : repris de `x-correlation-id` ou généré, renvoyé dans la réponse. */
  correlationId: string;
  log: Logger;
  params: Record<string, string>;
  query: Record<string, string>;
  /** Corps JSON désérialisé (objet vide si absent). */
  body: Record<string, any>;
}

type ApiFn = (ctx: ApiContext) => Promise<APIGatewayProxyStructuredResultV2>;

export interface AcceptedClient {
  userPoolId: string;
  clientId: string;
}

export interface AccessTokenVerifier {
  verify(token: string): Promise<{ sub: string }>;
  cacheJwks(jwks: { keys: any[] }, userPoolId: string): void;
}

const POOL_ID_RE = /^[a-z]{2}-[a-z]+-\d_[A-Za-z0-9]+$/;
const CLIENT_ID_RE = /^[a-z0-9]{20,40}$/;

/**
 * Couples (pool, client) dont les jetons d'accès sont acceptés : celui de Komparo (`COGNITO_USER_POOL_ID` /
 * `COGNITO_CLIENT_ID`) puis ceux d'applications du même propriétaire (`COGNITO_EXTRA_CLIENTS` =
 * `pool:client,pool:client`, ex. l'application Kaddie). Les entrées mal formées sont ignorées.
 */
export function acceptedClients(env: NodeJS.ProcessEnv = process.env): AcceptedClient[] {
  const out: AcceptedClient[] = [];
  const add = (userPoolId?: string, clientId?: string) => {
    if (!userPoolId || !clientId || !POOL_ID_RE.test(userPoolId) || !CLIENT_ID_RE.test(clientId)) return;
    if (!out.some((c) => c.userPoolId === userPoolId && c.clientId === clientId)) out.push({ userPoolId, clientId });
  };
  add(env.COGNITO_USER_POOL_ID?.trim(), env.COGNITO_CLIENT_ID?.trim());
  for (const pair of (env.COGNITO_EXTRA_CLIENTS ?? '').split(',')) {
    const [userPoolId, clientId] = pair.trim().split(':');
    add(userPoolId, clientId);
  }
  return out;
}

let cachedVerifier: { key: string; verifier: AccessTokenVerifier } | null = null;

/** Vérificateur de jetons d'accès Cognito, créé à la demande (les JWKS sont mis en cache par la bibliothèque). */
export function cognitoVerifier(): AccessTokenVerifier | null {
  const clients = acceptedClients();
  if (!clients.length) return null;
  const key = clients.map((c) => `${c.userPoolId}/${c.clientId}`).join(',');
  if (cachedVerifier?.key !== key) {
    const verifier = CognitoJwtVerifier.create(clients.map((c) => ({ ...c, tokenUse: 'access' as const })));
    cachedVerifier = { key, verifier: verifier as unknown as AccessTokenVerifier };
  }
  return cachedVerifier.verifier;
}

/**
 * Identité de l'appelant, dans l'ordre :
 * 1. claim `sub` d'un JWT déjà validé par un authorizer API Gateway ;
 * 2. `Authorization: Bearer <jeton d'accès Cognito>`, vérifié ici (signature, émetteur, client, expiration)
 *    pour l'un des couples pool/client acceptés (voir {@link acceptedClients}) ;
 * 3. en dev uniquement (ALLOW_DEV_USER_HEADER=true), l'en-tête `x-user-id`.
 */
export async function resolveUserId(event: APIGatewayProxyEventV2): Promise<string> {
  const sub = (event.requestContext as any)?.authorizer?.jwt?.claims?.sub;
  if (typeof sub === 'string' && sub) return sub;

  const authorization = event.headers?.authorization ?? event.headers?.Authorization;
  const bearer = authorization?.match(/^Bearer\s+(\S+)$/i)?.[1];
  if (bearer) {
    const verifier = cognitoVerifier();
    if (!verifier) throw new HttpError(401, 'Authentification requise');
    try {
      return (await verifier.verify(bearer)).sub;
    } catch {
      throw new HttpError(401, 'Jeton invalide ou expiré');
    }
  }

  if (process.env.ALLOW_DEV_USER_HEADER === 'true') {
    const header = event.headers?.['x-user-id'];
    if (header && header.length <= 128) return header;
  }
  throw new HttpError(401, 'Authentification requise');
}

function parseBody(event: APIGatewayProxyEventV2, maxBytes = 64_000): Record<string, any> {
  if (!event.body) return {};
  if (event.body.length > maxBytes) throw new HttpError(413, 'Corps de requête trop volumineux');
  const raw = event.isBase64Encoded ? Buffer.from(event.body, 'base64').toString('utf8') : event.body;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new HttpError(400, 'Corps JSON invalide');
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new HttpError(400, 'Le corps doit être un objet JSON');
  }
  return parsed as Record<string, any>;
}

function correlationIdOf(event: APIGatewayProxyEventV2): string {
  const header = event.headers?.['x-correlation-id'];
  if (header && /^[A-Za-z0-9._-]{8,64}$/.test(header)) return header;
  return randomUUID();
}

/** Enveloppe commune des lambdas : corrélation, auth, connexion DB, parsing et gestion centralisée des erreurs. */
export function api(fn: ApiFn, options: { auth?: boolean; db?: boolean; maxBodyBytes?: number } = {}) {
  const auth = options.auth !== false;
  return async (event: APIGatewayProxyEventV2): Promise<APIGatewayProxyStructuredResultV2> => {
    const correlationId = correlationIdOf(event);
    const log = createLogger({ correlationId, route: event.routeKey });
    const headers = { 'x-correlation-id': correlationId };
    const started = Date.now();
    try {
      const userId = auth ? await resolveUserId(event) : '';
      const body = parseBody(event, options.maxBodyBytes);
      if (options.db !== false) await connectToDatabase();
      const res = await fn({
        event,
        userId,
        correlationId,
        log,
        params: (event.pathParameters ?? {}) as Record<string, string>,
        query: (event.queryStringParameters ?? {}) as Record<string, string>,
        body,
      });
      log.debug('request.done', { status: res.statusCode, durationMs: Date.now() - started });
      return { ...res, headers: { ...(res.headers as Record<string, string>), ...headers } };
    } catch (err: any) {
      if (err instanceof HttpError) {
        if (err.statusCode >= 500) log.error('request.failed', { status: err.statusCode, message: err.message });
        return error(err.statusCode, err.message, err.details, headers);
      }
      if (err?.name === 'ValidationError') return error(400, 'Données invalides', err.errors, headers);
      if (err?.code === 11000) return error(409, 'Conflit : ressource déjà existante', undefined, headers);
      log.error('request.crashed', { message: err?.message, stack: err?.stack?.split('\n').slice(0, 5).join(' | ') });
      return error(500, 'Erreur interne du serveur', undefined, headers);
    }
  };
}

export function ok<T>(data: T) {
  return success(200, data);
}
