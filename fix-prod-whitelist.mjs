import pg from 'pg';
const { Client } = pg;

const client = new Client({
  connectionString: 'postgresql://primestack_db_opg2_user:edDvkmT6NJmqBaSmqxqVL79yzLarhI0K@dpg-dci0obi9lscs73avpq60-a.oregon-postgres.render.com/primestack_db_opg2',
  ssl: { rejectUnauthorized: false }
});

const IPS = [
  ['217.165.19.159', 'PrimeStack office - current machine'],
  ['217.165.17.194', 'PrimeStack Platform'],
  ['217.165.19.121', 'PrimeStack Sender Node'],
  ['81.137.11.198',  'MCPRO Kooperation'],
  ['202.78.201.100', 'Partner Network 1'],
  ['212.159.69.89',  'Partner Network 2'],
];

await client.connect();

// Check table structure
const cols = await client.query(`SELECT column_name FROM information_schema.columns WHERE table_name='IpWhitelistEntry' AND table_schema='public'`);
console.log('columns:', cols.rows.map(r => r.column_name).join(', '));

for (const [ip, label] of IPS) {
  const existing = await client.query(`SELECT id, status FROM "IpWhitelistEntry" WHERE "ipAddress"=$1 LIMIT 1`, [ip]);
  if (existing.rows.length === 0) {
    await client.query(
      `INSERT INTO "IpWhitelistEntry" (id, "ipAddress", label, status, "createdAt", "updatedAt") VALUES (gen_random_uuid(), $1, $2, 'ACTIVE', now(), now())`,
      [ip, label]
    );
    console.log('ADDED:', ip);
  } else if (existing.rows[0].status !== 'ACTIVE') {
    await client.query(`UPDATE "IpWhitelistEntry" SET status='ACTIVE', "updatedAt"=now() WHERE id=$1`, [existing.rows[0].id]);
    console.log('ACTIVATED:', ip);
  } else {
    console.log('EXISTS ACTIVE:', ip);
  }
}

const count = await client.query(`SELECT count(*) FROM "IpWhitelistEntry" WHERE status='ACTIVE'`);
console.log('Total active IPs:', count.rows[0].count);
await client.end();
