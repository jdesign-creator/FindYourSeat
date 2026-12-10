const {onCall, HttpsError} = require('firebase-functions/v2/https');
const {initializeApp} = require('firebase-admin/app');
const {getFirestore, FieldPath} = require('firebase-admin/firestore');

initializeApp();
const db=getFirestore();
const callableOptions={
  cors: ['https://jdesign-creator.github.io'],
  enforceAppCheck: true,
  maxInstances: 10
};

exports.deleteGuestRecord = onCall(
  { enforceAppCheck: true, region: "asia-southeast1" },
  async (request) => {
    if (!request.auth || request.auth.token.admin !== true) {
      throw new HttpsError("permission-denied", "Administrator access required.");
    }

    const guestId = request.data?.guestId;
    if (typeof guestId !== "string" || !guestId.trim()) {
      throw new HttpsError("invalid-argument", "A valid guest ID is required.");
    }

    const guestRef = db.collection("guests").doc(guestId);
    const guestSnap = await guestRef.get();
    if (!guestSnap.exists) {
      throw new HttpsError("not-found", "Guest record was not found.");
    }

    await guestRef.delete();
    return { success: true, deletedId: guestId };
  }
);

exports.clearAllGuestRecords = onCall(
  { enforceAppCheck: true, region: "asia-southeast1" },
  async (request) => {
    if (!request.auth || request.auth.token.admin !== true) {
      throw new HttpsError("permission-denied", "Administrator access required.");
    }

    const guestsRef = db.collection("guests");
    let deletedCount = 0;

    // Keep each batch below Firestore's 500-write limit.
    while (true) {
      const snapshot = await guestsRef.limit(400).get();
      if (snapshot.empty) break;

      const batch = db.batch();
      snapshot.docs.forEach((doc) => batch.delete(doc.ref));
      await batch.commit();
      deletedCount += snapshot.size;
    }

    return { success: true, deletedCount };
  }
);

function requireAdmin(request){
  if(!request.auth) throw new HttpsError('unauthenticated','Please sign in as an administrator.');
  if(request.auth.token?.admin!==true) throw new HttpsError('permission-denied','Administrator access required.');
}

async function deleteSeatDocsForGuestIds(guestIds){
  let deleted=0;
  // Firestore "in" queries accept up to 30 values.
  for(let i=0;i<guestIds.length;i+=30){
    const chunk=guestIds.slice(i,i+30);
    const snap=await db.collectionGroup('seats').where('guestId','in',chunk).get();
    for(let j=0;j<snap.docs.length;j+=400){
      const batch=db.batch();
      const docs=snap.docs.slice(j,j+400);
      docs.forEach(doc=>batch.delete(doc.ref));
      if(docs.length){await batch.commit();deleted+=docs.length;}
    }
  }
  return deleted;
}

// Public callable: returns only matching name and seating details, never the full guest list.
exports.searchGuestByName=onCall(callableOptions, async request => {
  const name=String(request.data?.name||'').trim();
  if(name.length<2 || name.length>80) throw new HttpsError('invalid-argument','Enter a name between 2 and 80 characters.');
  const normalized=name.toLocaleLowerCase();
  const snap=await db.collection('guests').orderBy('nameLower').startAt(normalized).endAt(normalized+'\uf8ff').limit(8).get();
  const matches=snap.docs.map(d=>{const g=d.data();return {id:d.id,name:g.name,tableNumber:g.tableNumber||'',seatNumber:g.seatNumber||'',seatCount:g.seatCount||1,guestType:g.guestType||'invited'};});
  return {matches};
});

// Admin callable: remove one guest record and that guest's assigned seat records.
exports.deleteGuestRecord=onCall(callableOptions, async request => {
  requireAdmin(request);
  const guestId=String(request.data?.guestId||'').trim();
  if(!guestId || guestId.length>150 || guestId.includes('/')) throw new HttpsError('invalid-argument','A valid guest ID is required.');
  const guestRef=db.collection('guests').doc(guestId);
  const guestSnap=await guestRef.get();
  if(!guestSnap.exists) throw new HttpsError('not-found','This guest record no longer exists.');
  await deleteSeatDocsForGuestIds([guestId]);
  await guestRef.delete();
  return {deleted:true,guestId};
});

// Admin callable: clear all guest records and their seat assignment documents.
// Table documents and floor-plan settings are deliberately preserved.
exports.clearAllGuestRecords=onCall(callableOptions, async request => {
  requireAdmin(request);
  let deletedCount=0;
  while(true){
    const snap=await db.collection('guests').orderBy(FieldPath.documentId()).limit(400).get();
    if(snap.empty) break;
    const ids=snap.docs.map(doc=>doc.id);
    await deleteSeatDocsForGuestIds(ids);
    for(let i=0;i<snap.docs.length;i+=400){
      const batch=db.batch();
      const docs=snap.docs.slice(i,i+400);
      docs.forEach(doc=>batch.delete(doc.ref));
      await batch.commit();
      deletedCount+=docs.length;
    }
  }
  return {deletedCount};
});
