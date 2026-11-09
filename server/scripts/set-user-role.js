const db = require('../db');

function cleanEmail(value) {
  return String(value || '').trim().toLowerCase();
}

async function main() {
  const email = cleanEmail(process.argv[2]);
  const role = String(process.argv[3] || '').trim().toLowerCase();
  if (!email || !email.includes('@') || (role !== 'citizen' && role !== 'admin')) {
    console.error('Usage: node --env-file=.env scripts/set-user-role.js person@example.com admin');
    console.error('The role must be admin or citizen. The account must already exist.');
    process.exitCode = 1;
    return;
  }

  const result = await db.query(
    `UPDATE users SET role = $1 WHERE email = $2 RETURNING id, role`,
    [role, email]
  );
  if (result.rows.length === 0) {
    console.error('No account uses that email. Register it first, then set the role.');
    process.exitCode = 1;
    return;
  }
  console.log(`Account ${result.rows[0].id} is now ${result.rows[0].role}.`);
}

main()
  .catch((err) => {
    console.error(err.message);
    process.exitCode = 1;
  })
  .finally(async () => {
    await db.end();
  });
