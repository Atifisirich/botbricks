// Minimal psql stand-in for machines without psql (e.g. Windows with portable Postgres binaries).
// Supports the flags scripts/db-reset.sh uses: -U -h -p -d -c -f -q -v. Every statement stops on the first error.
const path = require("path"); const fs = require("fs");
const { Client } = require(require.resolve("pg", { paths: [path.join(__dirname, "..")] }));
const a = process.argv.slice(2); const o = { user: "postgres", host: "localhost", database: "postgres", port: 5432 }; const jobs = [];
for (let i = 0; i < a.length; i++) { const x = a[i];
  if (x === "-U") o.user = a[++i]; else if (x === "-h") o.host = a[++i]; else if (x === "-d") o.database = a[++i];
  else if (x === "-p") o.port = +a[++i]; else if (x === "-c") jobs.push(a[++i]); else if (x === "-f") jobs.push(fs.readFileSync(a[++i], "utf8"));
  else if (x === "-v") i++; else if (x === "-q") {} else if (!x.startsWith("-")) o.database = x; }
(async () => { const c = new Client({ ...o, password: process.env.PGPASSWORD }); c.on("notice", () => {}); await c.connect();
  try { for (const j of jobs) await c.query(j); } catch (e) { console.error("psql-node:", e.message); process.exitCode = 3; } finally { await c.end(); } })();
