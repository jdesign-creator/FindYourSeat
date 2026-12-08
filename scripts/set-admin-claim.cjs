// Run after creating an administrator in Firebase Authentication:
// GOOGLE_APPLICATION_CREDENTIALS=./service-account.json node scripts/set-admin-claim.cjs admin@example.com
const admin = require('firebase-admin');
const email = process.argv[2];
if (!email) throw new Error('Usage: node scripts/set-admin-claim.cjs admin@example.com');
admin.initializeApp({credential:admin.credential.applicationDefault()});
(async()=>{
  const user=await admin.auth().getUserByEmail(email);
  await admin.auth().setCustomUserClaims(user.uid,{admin:true});
  console.log(`Granted admin access to ${email}. Ask the user to sign out and sign in again.`);
  process.exit(0);
})().catch(err=>{console.error(err);process.exit(1)});
