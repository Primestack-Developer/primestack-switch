import dotenv from "dotenv";

dotenv.config();

function required(key: string, fallback?: string): string {
  const value = process.env[key] ?? fallback;
  if (value === undefined) {
    throw new Error(`Missing required environment variable: ${key}`);
  }
  return value;
}

function int(key: string, fallback: number): number {
  const raw = process.env[key];
  if (raw === undefined || raw === "") return fallback;
  const parsed = parseInt(raw, 10);
  if (isNaN(parsed)) throw new Error(`Invalid integer for ${key}: ${raw}`);
  return parsed;
}

function list(key: string, fallback: string[]): string[] {
  const raw = process.env[key];
  if (!raw) return fallback;
  return raw.split(",").map((s) => s.trim()).filter(Boolean);
}

function productionRequired(key: string): string {
  const value = process.env[key]?.trim();
  if (!value) throw new Error(`Missing required environment variable in production: ${key}`);
  return value;
}

function productionSecret(key: string): string {
  const value = productionRequired(key);
  const weakValues = new Set([
    "dev-secret-change-in-production",
    "change-me-in-production-use-a-256-bit-key",
    "dev-secret-change-in-production-use-a-256-bit-key-please",
  ]);
  if (value.length < 32 || weakValues.has(value.toLowerCase()) || weakValues.has(value)) {
    throw new Error(`Invalid weak value for ${key} in production`);
  }
  return value;
}

export const config = {
  app: {
    name: required("APP_NAME", "primestack-global-server-network"),
    env: required("NODE_ENV", "development"),
    port: int("PORT", 9006),
    host: required("HOST", "0.0.0.0"),
    logLevel: required("LOG_LEVEL", "info"),
    trustedProxies: required("TRUSTED_PROXIES", "")
      .split(",")
      .map((value) => value.trim())
      .filter(Boolean),
  },

  database: {
    url: required("DATABASE_URL", "postgresql://primestack:primestack@localhost:5432/primestack?schema=public"),
  },

  redis: {
    host: required("REDIS_HOST", "localhost"),
    port: int("REDIS_PORT", 6379),
    password: process.env.REDIS_PASSWORD || undefined,
    db: int("REDIS_DB", 0),
  },

  kafka: {
    /**
     * Event streaming backbone. Disabled by default: with no brokers configured
     * the publisher buffers events in-process so the API keeps working in dev.
     */
    enabled: required("KAFKA_ENABLED", "false").toLowerCase() === "true",
    brokers: list("KAFKA_BROKERS", []),
    clientId: required("KAFKA_CLIENT_ID", "primestack-switch"),
    groupId: required("KAFKA_GROUP_ID", "primestack-switch"),
    ssl: required("KAFKA_SSL", "false").toLowerCase() === "true",
    saslMechanism: process.env.KAFKA_SASL_MECHANISM?.trim() || undefined,
    saslUsername: process.env.KAFKA_SASL_USERNAME?.trim() || undefined,
    saslPassword: process.env.KAFKA_SASL_PASSWORD?.trim() || undefined,
    /** How many undelivered events to retain in-process when Kafka is off. */
    bufferLimit: int("KAFKA_BUFFER_LIMIT", 500),
  },

  jwt: {
    secret: process.env.NODE_ENV === "production"
      ? productionSecret("JWT_SECRET")
      : required("JWT_SECRET", "dev-secret-change-in-production"),
    expiresIn: required("JWT_EXPIRES_IN", "24h"),
  },

  agentKyc: {
    pinPepper: process.env.AGENT_PIN_PEPPER?.trim() ||
      (process.env.NODE_ENV === "production" ? undefined : "dev-agent-pin-pepper-change-in-production"),
    encryptionKey: process.env.AGENT_KYC_ENCRYPTION_KEY?.trim() ||
      (process.env.NODE_ENV === "production" ? undefined : "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA="),
  },

  hmac: {
    algorithm: required("HMAC_ALGORITHM", "sha256").trim().toLowerCase(),
    headerPrefix: required("HMAC_HEADER_PREFIX", "x-primestack").trim().toLowerCase(),
  },

  inboundWebhook: {
    /**
     * Shared secret for the inbound real-funds webhook. Left empty by default:
     * an unconfigured secret makes the webhook reject every request rather than
     * accept unsigned credits.
     */
    secret: process.env.INBOUND_WEBHOOK_SECRET?.trim() ?? "",
    maxTimestampDriftMs: int("INBOUND_WEBHOOK_MAX_TIMESTAMP_DRIFT_MS", 300000),
    /**
     * Ledger account that is debited when external funds are credited to a
     * terminal. It must be an ASSET account, because ASSET debits are the only
     * ones the ledger engine allows to go unbacked.
     */
    fundingAccountPrefix: required("INBOUND_FUNDING_ACCOUNT_PREFIX", "SYSTEM-FUNDING"),
  },

  /**
   * Outbound notice sent to a whitelisted sender's callback URL when the
   * operator pings it. Reuses the inbound webhook secret unless a dedicated
   * secret is supplied, so a single configured secret signs both directions.
   */
  t2tNotify: {
    secret:
      process.env.T2T_NOTIFY_SECRET?.trim() ||
      process.env.INBOUND_WEBHOOK_SECRET?.trim() ||
      "",
    timeoutMs: int("T2T_NOTIFY_TIMEOUT_MS", 5000),
  },

  rateLimit: {
    max: int("RATE_LIMIT_MAX", 100),
    window: int("RATE_LIMIT_WINDOW", 60),
  },

  i18n: {
    defaultLanguage: required("DEFAULT_LANGUAGE", "en"),
    supportedLanguages: list("SUPPORTED_LANGUAGES", ["en", "fr", "es", "ar", "pt"]),
  },

  s2s: {
    /**
     * 64-hex-char (32-byte) AES-256-GCM key for encrypting connection API secrets at rest.
     * Must be set via S2S_SECRET_KEY environment variable in production.
     */
    secretKey: process.env.NODE_ENV === "production"
      ? productionSecret("S2S_SECRET_KEY")
      : required("S2S_SECRET_KEY", "0000000000000000000000000000000000000000000000000000000000000000"),
  },
  cors: {
    origins: list("CORS_ORIGINS", process.env.NODE_ENV === "production" ? [] : ["http://localhost:9004", "http://localhost:9005", "http://localhost:9006"]),
  },
  wise: {
    enabled: required("WISE_VIRTUAL_ACCOUNTS_ENABLED", "false").toLowerCase() === "true",
    provisioningEnabled: required("WISE_VIRTUAL_ACCOUNT_PROVISIONING_ENABLED", "false").toLowerCase() === "true",
    apiKey: process.env.WISE_API_KEY?.trim() ?? "",
    profileId: process.env.WISE_PROFILE_ID?.trim() ?? "",
    environment: required("WISE_ENV", "sandbox").toLowerCase() === "live" ? "live" as const : "sandbox" as const,
    liveUrl: process.env.WISE_LIVE_URL?.trim() || "https://api.transferwise.com",
    sandboxUrl: process.env.WISE_SANDBOX_URL?.trim() || "https://api.sandbox.transferwise.tech",
    webhookPublicKey: process.env.WISE_WEBHOOK_PUBLIC_KEY?.trim().replace(/\\n/g, "\n") ?? "",
    /**
     * Public HTTPS URL Wise delivers `balances#update` events to. It must be
     * reachable from the internet and must end in `/wise/webhook`.
     */
    webhookUrl: process.env.WISE_WEBHOOK_URL?.trim() ?? "",
    /**
     * Platform receiving account. Override with WISE_PLATFORM_IBAN / WISE_PLATFORM_BIC.
     * Spaces are stripped so route matching stays stable.
     */
    platformIban: (process.env.WISE_PLATFORM_IBAN ?? "BE19905861593312").replace(/\s/g, "").toUpperCase(),
    platformBic: (process.env.WISE_PLATFORM_BIC ?? "TRWIBEB1XXX").replace(/\s/g, "").toUpperCase(),
    /**
     * `delivery.version` sent when the webhook subscription is created. It sets
     * the `schema_version` Wise stamps on every delivered event.
     */
    webhookDeliveryVersion: process.env.WISE_WEBHOOK_DELIVERY_VERSION?.trim() || "4.0.0",
    /** Reject webhook deliveries older than this (replay window, hours). */
    webhookMaxAgeHours: Number(process.env.WISE_WEBHOOK_MAX_AGE_HOURS?.trim() || "24"),
    /** Absolute Decimal tolerance used when reconciling settlement amounts. */
    reconTolerance: process.env.WISE_RECON_TOLERANCE?.trim() || "0.01",
  },
  banks: {
    sg: {
      accountHolder: process.env.BANK_SG_ACCOUNT_HOLDER ?? "",
      bankName:      process.env.BANK_SG_BANK_NAME      ?? "",
      accountNumber: process.env.BANK_SG_ACCOUNT_NUMBER  ?? "",
      swiftBic:      process.env.BANK_SG_SWIFT_BIC       ?? "",
      currency:      process.env.BANK_SG_CURRENCY         ?? "SGD",
      country:       process.env.BANK_SG_COUNTRY          ?? "SG",
    },
    in2: {
      accountHolder: process.env.BANK_IN2_ACCOUNT_HOLDER ?? "",
      bankName:      process.env.BANK_IN2_BANK_NAME      ?? "",
      accountNumber: process.env.BANK_IN2_ACCOUNT_NUMBER  ?? "",
      merchantId:    process.env.BANK_IN2_MERCHANT_ID     ?? "",
      vpa:           process.env.BANK_IN2_VPA             ?? "",
      mobile:        process.env.BANK_IN2_MOBILE           ?? "",
      swiftBic:      process.env.BANK_IN2_SWIFT_BIC        ?? "ICICINBBCTS",
      currency:      process.env.BANK_IN2_CURRENCY         ?? "INR",
      country:       process.env.BANK_IN2_COUNTRY          ?? "IN",
      gateway:       process.env.BANK_IN2_GATEWAY          ?? "ICICI_EAZYPAY",
    },
  },
  stripe: {
    secretKey:           process.env.STRIPE_SECRET_KEY?.trim()           ?? "",
    publishableKey:      process.env.STRIPE_PUBLISHABLE_KEY?.trim()      ?? "",
    webhookSecret:       process.env.STRIPE_WEBHOOK_SECRET?.trim()       ?? "",
    currency:            (process.env.STRIPE_COLLECTION_CURRENCY?.trim() ?? "EUR").toUpperCase(),
    statementDescriptor: process.env.STRIPE_STATEMENT_DESCRIPTOR?.trim() ?? "PRIMESTACK TECH",
    destinationAccount:  process.env.STRIPE_DESTINATION_ACCOUNT?.trim()  ?? "VAULT:LOUIS-CALTEN:EUR",
    /**
     * LOUIS CALTEN INTERNATIONAL LLP receiving account.
     * Banking Circle · DE96 2022 0800 0029 3844 95 · SXPYDEHH
     */
    receivingIban:  "DE96202208000029384495",
    receivingBic:   "SXPYDEHH",
    receivingName:  "LOUIS CALTEN INTERNATIONAL LLP",
    receivingBank:  "Banking Circle",
  },

  transak: {
    /** Partner API key from dashboard.transak.com → Settings → API Keys */
    apiKey: process.env.TRANSAK_API_KEY?.trim() ?? "",
    /**
     * Partner Access Token — used as the HS256 secret to verify every
     * incoming webhook JWT. Never log or expose this value.
     */
    partnerAccessToken: process.env.TRANSAK_PARTNER_ACCESS_TOKEN?.trim() ?? "",
    /** PRODUCTION or STAGING */
    environment: (process.env.TRANSAK_ENVIRONMENT?.trim().toUpperCase() === "PRODUCTION"
      ? "PRODUCTION"
      : "STAGING") as "PRODUCTION" | "STAGING",
    /** API base URL — derived automatically from environment */
    get apiBaseUrl(): string {
      return this.environment === "PRODUCTION"
        ? "https://api-gateway.transak.com"
        : "https://api-gateway-stg.transak.com";
    },
    /** Widget base URL — derived automatically from environment */
    get widgetBaseUrl(): string {
      return this.environment === "PRODUCTION"
        ? "https://global.transak.com"
        : "https://global-stg.transak.com";
    },
    /**
     * PrimeStack merchant code whose wallet receives on-ramp credits when
     * Transak fires ORDER_COMPLETED. Set to PSM-4AA182A2 by default.
     */
    creditMerchantCode: process.env.TRANSAK_CREDIT_MERCHANT_CODE?.trim() ?? "PSM-4AA182A2",
    /** Webhook endpoint registered in the Transak partner dashboard */
    webhookUrl: "https://primestack-switch.onrender.com/transak/webhook",
  },

  nowpayments: {
    /** API key from nowpayments.io dashboard → Settings → API Keys */
    apiKey: process.env.NOWPAYMENTS_API_KEY?.trim() ?? "",
    /** IPN secret key — used to verify HMAC-SHA512 webhook signatures */
    ipnSecret: process.env.NOWPAYMENTS_IPN_SECRET?.trim() ?? "",
    /** JWT token — obtained via POST /v1/auth (email+password) */
    jwtToken: process.env.NOWPAYMENTS_JWT_TOKEN?.trim() ?? "",
    /** sandbox or production */
    get apiBaseUrl(): string {
      return process.env.NOWPAYMENTS_SANDBOX === "true"
        ? "https://api-sandbox.nowpayments.io/v1"
        : "https://api.nowpayments.io/v1";
    },
    /** IPN callback URL registered on each payment */
    ipnCallbackUrl: "https://primestack-switch.onrender.com/nowpayments/webhook",
    /** Merchant that receives credits on payment completion */
    creditMerchantCode: process.env.NOWPAYMENTS_CREDIT_MERCHANT_CODE?.trim() ?? "PSM-4AA182A2",
    /** Default crypto currency for receiving payments */
    defaultPayCurrency: process.env.NOWPAYMENTS_DEFAULT_PAY_CURRENCY?.trim() ?? "usdttrc20",
  },
} as const;

export type AppConfig = typeof config;
