# Road Ranker

Citizens report road problems. An open report of the same category nearby can be confirmed instead of filed again. Administrators update status, and a priority score orders the queue.

## What is included

- Register, log in, and log out with a session cookie.
- File a report on a map. If the browser denies GPS, the map still opens so the pin can be placed. Open reports within 1 km appear on that map. Confirming one requires a phone location near the stored pin and counts once per citizen.
- One optional photo per new report (JPEG, PNG, or WebP, up to 2 MB).
- A prompt when a nearby open report of the same category already exists. Confirming it adds one confirmation. Choosing a different problem stores a separate report.
- My Reports, with the current status and a status history for each report.
- An admin queue and map. Only an administrator can change status. Administrators can also see who changed a status.

## Priority score

`priority = 0.36 × severity + 0.28 × age + 0.24 × confirmations + 0.12 × location`, rounded to 3 decimals.

- Severity: Low 0.2, Medium 0.6, High 1.0. Any other value is scored as Low.
- Age: whole days since `submission_timestamp`, divided by 30 and capped at 1.
- Confirmations: `log10(1 + count) / log10(101)`, capped at 100 confirmations.
- Location: 0 to 1, from the map pin. A missing or failed lookup uses 0.35.

The pin is `lat` and `long`. After the report is saved, OpenStreetMap is asked which carriageway is within 25 metres and whether a hospital or school is nearby. A closer residential or service road keeps that lower class when a highway is also nearby. The request has a 4 second timeout. If it fails, the report stays at 0.35 and can be retried at the next 00:10, at most three attempts. A restart does not send those requests. Reports that were already resolved keep their existing priority score and are not looked up.

A Medium report that is 30 days old, has one confirmation, and has a neutral location scores 0.574. A High report filed today with one confirmation and a neutral location scores 0.438. The older Medium report ranks higher. Scores are stored when a report is created or confirmed, and again each night for reports that are not Resolved. The admin queue uses red above 0.438 and amber above 0.294.

A new report records Pending with no previous status. Each later status change adds a history row in the same transaction. Citizens see the times and statuses for their own reports. Administrators also see the name stored when the change was made.

## Requirements

- Node.js 20 or newer
- PostgreSQL
- npm

## Setup

From the project folder:

```bash
psql -U postgres -c "CREATE DATABASE road_ranker_db;"
psql -U postgres -d road_ranker_db -f server/schema.sql
```

Copy `server/.env.example` to `server/.env` and set the database password and `SESSION_SECRET`. Registration always creates a citizen. After that account exists, grant or revoke admin access from the server folder:

```bash
node --env-file=.env scripts/set-user-role.js person@example.com admin
node --env-file=.env scripts/set-user-role.js person@example.com citizen
```

The command changes only that account's role. Login does not promote or demote anyone.

```bash
cd server
npm install
npm start
```

The API listens on port 5000. In another terminal:

```bash
cd client
npm install
npm start
```

Open http://localhost:3000. The client calls http://localhost:5000.

Uploaded photos are written to `server/uploads/` and are not committed.

## Tests

The priority tests do not need a database.

```bash
cd server
npm test
```
