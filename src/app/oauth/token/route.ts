import { NextRequest, NextResponse } from "next/server";
import {
  consumeAuthCode,
  findAuthCode,
  getClient,
  isGrantType,
  SUPPORTED_GRANT_TYPES,
  type GrantType,
} from "@/lib/oauth-store";
import {
  createMcpToken,
  verifyMcpToken,
  verifyPkce,
  ACCESS_TOKEN_TTL,
  REFRESH_TOKEN_TTL,
} from "@/lib/oauth-tokens";
import { logger } from "@/lib/logger";
import { claimToken, isTokenFamilyRevoked, revokeFamilyOnReuse } from "@/lib/token-blocklist";
import { getActiveUser } from "@/lib/auth-server";
import { createMcpGrant, touchMcpGrant } from "@/lib/mcp-grants";

/**
 * Parse the request body. Supports both application/x-www-form-urlencoded
 * and application/json, as required by OAuth 2.0.
 */
async function parseBody(
  request: NextRequest
): Promise<Record<string, string>> {
  const contentType = request.headers.get("content-type") || "";
  if (contentType.includes("application/json")) {
    const json = await request.json();
    const result: Record<string, string> = {};
    for (const [k, v] of Object.entries(json)) {
      if (typeof v === "string") result[k] = v;
    }
    return result;
  }
  // Default: form-urlencoded
  const text = await request.text();
  const params = new URLSearchParams(text);
  const result: Record<string, string> = {};
  for (const [k, v] of params) result[k] = v;
  return result;
}

function errorResponse(
  error: string,
  description: string,
  status: number = 400
) {
  return NextResponse.json(
    { error, error_description: description },
    { status }
  );
}

/**
 * POST /oauth/token
 *
 * OAuth 2.0 Token Endpoint (RFC 6749 Section 3.2).
 * Supports authorization_code and refresh_token grant types.
 */
export async function POST(request: NextRequest) {
  const body = await parseBody(request);
  const grantType = body.grant_type;

  if (!isGrantType(grantType)) {
    return errorResponse(
      "unsupported_grant_type",
      `Supported grant types: ${SUPPORTED_GRANT_TYPES.join(", ")}`
    );
  }
  return GRANT_HANDLERS[grantType](body);
}

const GRANT_HANDLERS: Record<GrantType, (body: Record<string, string>) => Promise<NextResponse>> = {
  authorization_code: handleAuthorizationCode,
  refresh_token: handleRefreshToken,
};

async function handleAuthorizationCode(body: Record<string, string>) {
  const { code, redirect_uri, client_id, code_verifier } = body;

  if (!code || !redirect_uri || !client_id || !code_verifier) {
    return errorResponse(
      "invalid_request",
      "code, redirect_uri, client_id, and code_verifier are required"
    );
  }

  const client = await getClient(client_id);
  if (!client) {
    return errorResponse("invalid_client", "Unknown client_id");
  }
  if (!client.grant_types.includes("authorization_code")) {
    return errorResponse("unauthorized_client", "Client is not registered for authorization_code");
  }

  // Validate the exchange before consuming the code, so a request that merely
  // carries a leaked code cannot burn it and deny the legitimate exchange.
  let authCode;
  try {
    authCode = await findAuthCode(code);
  } catch (err) {
    logger.error("handleAuthorizationCode: failed to load auth code", err);
    return errorResponse("server_error", "Internal server error", 500);
  }
  if (!authCode) {
    return errorResponse(
      "invalid_grant",
      "Invalid or expired authorization code"
    );
  }

  if (authCode.redirectUri !== redirect_uri) {
    return errorResponse("invalid_grant", "redirect_uri mismatch");
  }

  if (authCode.clientId !== client_id) {
    return errorResponse("invalid_grant", "client_id mismatch");
  }

  const pkceValid = await verifyPkce(code_verifier, authCode.codeChallenge);
  if (!pkceValid) {
    return errorResponse("invalid_grant", "PKCE verification failed");
  }

  let consumed;
  try {
    consumed = await consumeAuthCode(code);
  } catch (err) {
    logger.error("handleAuthorizationCode: failed to consume auth code", err);
    return errorResponse("server_error", "Internal server error", 500);
  }
  if (!consumed) {
    return errorResponse("invalid_grant", "Authorization code has already been used");
  }

  // Issue tokens; a fresh authorization starts a new token family, recorded as the user's grant
  const familyId = crypto.randomUUID();
  try {
    await createMcpGrant(familyId, authCode.userId, client_id);
  } catch (err) {
    logger.error("handleAuthorizationCode: failed to record MCP grant", err);
    return errorResponse("server_error", "Internal server error", 500);
  }
  const accessToken = await createMcpToken(
    { userId: authCode.userId, email: authCode.email, type: "mcp_access", clientId: client_id, familyId },
    ACCESS_TOKEN_TTL
  );
  const refreshToken = await createMcpToken(
    { userId: authCode.userId, email: authCode.email, type: "mcp_refresh", clientId: client_id, familyId },
    REFRESH_TOKEN_TTL
  );

  return NextResponse.json({
    access_token: accessToken,
    token_type: "Bearer",
    expires_in: ACCESS_TOKEN_TTL,
    refresh_token: refreshToken,
  });
}

async function handleRefreshToken(body: Record<string, string>) {
  const { refresh_token, client_id } = body;

  if (!refresh_token || !client_id) {
    return errorResponse(
      "invalid_request",
      "refresh_token and client_id are required"
    );
  }

  // Validate client exists
  const client = await getClient(client_id);
  if (!client) {
    return errorResponse("invalid_client", "Unknown client_id");
  }
  if (!client.grant_types.includes("refresh_token")) {
    return errorResponse("unauthorized_client", "Client is not registered for refresh_token");
  }

  // Verify the refresh token
  const tokenData = await verifyMcpToken(refresh_token, "mcp_refresh");
  if (!tokenData) {
    return errorResponse("invalid_grant", "Invalid or expired refresh token");
  }

  // Validate client_id matches the token's bound client
  if (tokenData.clientId !== client_id) {
    logger.warn("OAuth refresh token client_id mismatch — possible token replay attempt", {
      tokenClientId: tokenData.clientId,
      requestClientId: client_id,
      userId: tokenData.userId,
    });
    return errorResponse("invalid_grant", "client_id mismatch");
  }

  if (tokenData.familyId) {
    let familyRevoked;
    try {
      familyRevoked = await isTokenFamilyRevoked(tokenData.familyId);
    } catch {
      return errorResponse("server_error", "Internal server error", 500);
    }
    if (familyRevoked) {
      logger.warn("OAuth refresh rejected — token family revoked after reuse", {
        userId: tokenData.userId,
        clientId: tokenData.clientId,
      });
      return errorResponse("invalid_grant", "Refresh token has been revoked");
    }
  }

  let user;
  try {
    user = await getActiveUser(tokenData.userId);
  } catch (err) {
    logger.error("OAuth refresh: user lookup failed", err);
    return errorResponse("server_error", "Internal server error", 500);
  }
  if (!user) {
    logger.warn("OAuth refresh rejected — user deleted or no longer allowed", { userId: tokenData.userId });
    return errorResponse("invalid_grant", "User is no longer authorized");
  }

  // Single-use enforcement: atomically claim the jti BEFORE issuing new tokens.
  // This eliminates the TOCTOU race — only the first request to claim the slot
  // proceeds; a concurrent replay attempt will receive a P2002 and be rejected.
  // Legacy tokens (no jti) skip the blocklist and rotate normally.
  if (!tokenData.jti) {
    logger.warn("OAuth refresh token missing jti — legacy pre-rotation token, skipping revocation check", {
      userId: tokenData.userId,
      clientId: tokenData.clientId,
    });
  } else {
    const expiresAt = tokenData.exp ? new Date(tokenData.exp * 1000) : new Date(Date.now() + REFRESH_TOKEN_TTL * 1000);
    let claimed;
    try {
      claimed = await claimToken(tokenData.jti, tokenData.userId, expiresAt);
    } catch {
      return errorResponse("server_error", "Internal server error", 500);
    }
    if (!claimed) {
      let familyRevoked;
      try {
        // The family row must outlive every member, the newest of which was minted after this token.
        const familyExpiresAt = new Date(Date.now() + REFRESH_TOKEN_TTL * 1000);
        familyRevoked = await revokeFamilyOnReuse(tokenData.jti, tokenData.familyId, tokenData.userId, familyExpiresAt);
      } catch (err) {
        logger.error("OAuth refresh: token family revocation failed", err);
        return errorResponse("server_error", "Internal server error", 500);
      }
      logger.warn("OAuth refresh token reuse detected — concurrent or replayed use", {
        jti: tokenData.jti,
        userId: tokenData.userId,
        clientId: tokenData.clientId,
        familyRevoked,
      });
      return errorResponse("invalid_grant", "Refresh token has already been used");
    }
  }

  // Issue new tokens in the presented token's family (legacy tokens without one start a family),
  // whose grant records the use; a family minted before grants existed gets its grant here.
  const familyId = tokenData.familyId ?? crypto.randomUUID();
  let granted;
  try {
    granted = await touchMcpGrant(familyId, user.userId, tokenData.clientId);
  } catch (err) {
    logger.error("OAuth refresh: failed to record MCP grant", err);
    return errorResponse("server_error", "Internal server error", 500);
  }
  if (!granted) {
    logger.warn("OAuth refresh rejected — grant revoked during the refresh", {
      userId: tokenData.userId,
      clientId: tokenData.clientId,
    });
    return errorResponse("invalid_grant", "Refresh token has been revoked");
  }
  const accessToken = await createMcpToken(
    { userId: user.userId, email: user.email, type: "mcp_access", clientId: tokenData.clientId, familyId },
    ACCESS_TOKEN_TTL
  );
  const newRefreshToken = await createMcpToken(
    { userId: user.userId, email: user.email, type: "mcp_refresh", clientId: tokenData.clientId, familyId },
    REFRESH_TOKEN_TTL
  );

  return NextResponse.json({
    access_token: accessToken,
    token_type: "Bearer",
    expires_in: ACCESS_TOKEN_TTL,
    refresh_token: newRefreshToken,
  });
}
