import { FastifyInstance, FastifyRequest, FastifyReply } from "fastify";
import fp from "fastify-plugin";
import { redis } from "../core/redis.js";
import { prisma } from "../core/database.js";
import { IpNotWhitelistedError } from "../core/errors.js";
import { logger } from "../core/logger.js";

/**
 * IP Whitelist plugin.
 *
 * Caches the whitelist in Redis for fast lookups (TTL 60s).
 * Supports both single IPs and CIDR ranges.
 *
 * Routes can opt in to IP whitelisting by setting `config.ipWhitelist: true`
 * or the plugin can be applied globally with specific routes excluded.
 */

declare module "fastify" {
  interface FastifyContextConfig {
    ipWhitelist?: boolean;
  }
}

const WHITELIST_CACHE_KEY = "ipwhitelist:active:v2";
const CACHE_TTL_SECONDS = 60;

/**
 * A single snapshot of every IP the platform accepts.
 *
 * `active` merges two stores that must behave as one list:
 *  - `IpWhitelistEntry` — platform-wide entries (admin IP Whitelist page)
 *  - `T2tIpWhitelist`    — sender IPs registered from the T2T Engine page
 *
 * `globalCount` is kept separately so "empty means open" still keys off the
 * platform-wide store only, and registering a T2T sender never flips the whole
 * platform into lockdown.
 */
type WhitelistSnapshot = {
  active: string[];
  globalCount: number;
};

function isIpInCidr(ip: string, cidr: string): boolean {
  const [base, prefixStr] = cidr.split("/");
  if (!prefixStr) return ip === cidr;

  const prefix = parseInt(prefixStr, 10);
  const ipParts = ip.split(".").map(Number);
  const baseParts = base.split(".").map(Number);

  if (ipParts.length !== 4 || baseParts.length !== 4) return false;

  const ipNum = (ipParts[0] << 24) | (ipParts[1] << 16) | (ipParts[2] << 8) | ipParts[3];
  const baseNum = (baseParts[0] << 24) | (baseParts[1] << 16) | (baseParts[2] << 8) | baseParts[3];
  const mask = prefix === 0 ? 0 : (-1 << (32 - prefix)) >>> 0;

  return (ipNum & mask) === (baseNum & mask);
}

/** Redis is an optional cache: the whitelist is always authoritative in Postgres. */
function redisReady(): boolean {
  return redis.status === "ready";
}

async function getCachedWhitelist(): Promise<WhitelistSnapshot> {
  if (redisReady()) {
    try {
      const cached = await redis.get(WHITELIST_CACHE_KEY);
      if (cached) {
        try {
          const parsed = JSON.parse(cached) as WhitelistSnapshot;
          if (
            parsed &&
            Array.isArray(parsed.active) &&
            typeof parsed.globalCount === "number"
          ) {
            return parsed;
          }
        } catch {
          // cache corrupted — fall through to DB
        }
      }
    } catch (err) {
      logger.warn({ err }, "IP whitelist cache read failed — falling back to database");
    }
  }

  const [globalEntries, t2tEntries] = await Promise.all([
    prisma.ipWhitelistEntry.findMany({
      where: { status: "ACTIVE" },
      select: { ipAddress: true },
    }),
    prisma.$queryRaw<{ ip: string }[]>`SELECT ip FROM "T2tIpWhitelist"`,
  ]);

  const snapshot: WhitelistSnapshot = {
    active: [
      ...globalEntries.map((e) => e.ipAddress),
      ...t2tEntries.map((e) => e.ip),
    ],
    globalCount: globalEntries.length,
  };
  if (redisReady()) {
    try {
      await redis.set(
        WHITELIST_CACHE_KEY,
        JSON.stringify(snapshot),
        "EX",
        CACHE_TTL_SECONDS,
      );
    } catch (err) {
      logger.warn({ err }, "IP whitelist cache write failed");
    }
  }
  return snapshot;
}

export async function isIpWhitelisted(ip: string): Promise<boolean> {
  const { active, globalCount } = await getCachedWhitelist();
  // If no platform-wide entries exist at all, allow all (open mode for dev)
  if (globalCount === 0) return true;

  for (const entry of active) {
    if (isIpInCidr(ip, entry)) return true;
  }

  return false;
}

/** Invalidate the IP whitelist cache — call after CRUD operations */
export async function invalidateIpWhitelistCache(): Promise<void> {
  if (!redisReady()) return;
  try {
    await redis.del(WHITELIST_CACHE_KEY);
    logger.debug("IP whitelist cache invalidated");
  } catch (err) {
    logger.warn({ err }, "IP whitelist cache invalidation failed");
  }
}

/**
 * Routes that authenticate via cryptographic signature (RSA-SHA256 webhook
 * signatures or HMAC) rather than source IP. Their senders use dynamic IPs
 * that cannot be allowlisted, so they bypass the IP whitelist entirely.
 */
const SIGNATURE_AUTH_ROUTES = [
  "/wise/webhook",
  "/webhooks/inbound",
  "/t2t/inbound",
  "/s2s/connections/",
];

function isSignatureAuthRoute(url: string): boolean {
  return SIGNATURE_AUTH_ROUTES.some((prefix) => url.startsWith(prefix));
}

export async function ipWhitelistPlugin(app: FastifyInstance): Promise<void> {
  app.addHook("onRequest", async (request: FastifyRequest, _reply: FastifyReply) => {
    // Skip for health checks, documentation, admin login, and signature-authenticated webhooks
    if (
      request.url.startsWith("/health") ||
      request.url.startsWith("/docs") ||
      request.url.startsWith("/admin/login") ||
      request.url.startsWith("/login") ||
      request.url === "/t2t/ping" ||
      request.url.startsWith("/alarm/ping") ||
      request.url.startsWith("/t2t/whitelist") ||
      request.url.startsWith("/admin/") ||
      isSignatureAuthRoute(request.url) ||
      request.url.startsWith("/wise/webhook")
    ) {
      return;
    }

    // Check if route has ipWhitelist disabled
    if (request.routeOptions?.config?.ipWhitelist === false) {
      return; // explicitly disabled on this route
    }

    const clientIp = request.ip;
    const allowed = await isIpWhitelisted(clientIp);

    if (!allowed) {
      logger.warn({ ip: clientIp, url: request.url }, "IP not whitelisted — request blocked");
      throw new IpNotWhitelistedError(clientIp);
    }
  });
}

export default fp(ipWhitelistPlugin, { name: "ip-whitelist" });
