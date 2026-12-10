// Run this script from the functions folder:
// node scripts/set-admin-claim.cjs <FIREBASE_AUTH_UID>

const admin = require('firebase-admin');

const uid = process.argv[2];

if (!uid) {
  throw new Error(
    'Usage: node scripts/set-admin-claim.cjs <FIREBASE_AUTH_UID>'
  );
}

admin.initializeApp({
  credential: admin.credential.applicationDefault()
});

async function setAdminClaim() {
  const user = await admin.auth().getUser(uid);

  // Preserve existing custom claims
  const existingClaims = user.customClaims || {};

  await admin.auth().setCustomUserClaims(user.uid, {
    ...existingClaims,
    admin: true
  });

  console.log('----------------------------------');
  console.log('Admin claim successfully assigned!');
  console.log(`User UID: ${user.uid}`);
  console.log(`User Email: ${user.email}`);
  console.log('Admin: true');
  console.log('----------------------------------');
  console.log('Please sign out and sign in again.');
}

setAdminClaim().catch(error => {
  console.error('Failed to assign admin claim:', error);
  process.exit(1);
});
