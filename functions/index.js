const {onCall, HttpsError} = require('firebase-functions/v2/https');
const {initializeApp} = require('firebase-admin/app');
const {getFirestore} = require('firebase-admin/firestore');
initializeApp();
const db=getFirestore();

// Public callable: returns only matching name and seating details, never the full guest list.
exports.searchGuestByName=onCall({
  cors: ['https://jdesign-creator.github.io'],
  enforceAppCheck: true,
  maxInstances: 10
}, async request => {
  const name=String(request.data?.name||'').trim();
  if(name.length<2 || name.length>80) throw new HttpsError('invalid-argument','Enter a name between 2 and 80 characters.');
  const normalized=name.toLocaleLowerCase();
  const snap=await db.collection('guests').orderBy('nameLower').startAt(normalized).endAt(normalized+'\uf8ff').limit(8).get();
  const matches=snap.docs.map(d=>{const g=d.data();return {id:d.id,name:g.name,tableNumber:g.tableNumber||'',seatNumber:g.seatNumber||'',seatCount:g.seatCount||1,guestType:g.guestType||'invited'};});
  return {matches};
});
