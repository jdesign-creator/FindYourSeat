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

  if(name.length<1 || name.length>80){
    throw new HttpsError(
      'invalid-argument',
      'Enter a name between 1 and 80 characters.'
    );
  }

  // Normalize Unicode and ignore English letter case.
  const normalized=name.normalize('NFKC').toLocaleLowerCase();

  // Read guest records on the server only.
  const snap=await db.collection('guests').get();

  const matches=snap.docs
    .map(d=>{
      const g=d.data();

      const guestName=String(g.name||'');
      const storedName=String(g.nameLower||guestName);

      const normalizedGuestName=storedName
        .normalize('NFKC')
        .toLocaleLowerCase();

      return {
        id:d.id,
        name:guestName,
        normalizedName:normalizedGuestName,
        tableNumber:g.tableNumber||'',
        seatNumber:g.seatNumber||'',
        seatCount:g.seatCount||1,
        guestType:g.guestType||'invited'
      };
    })
    // Match the search keyword anywhere in the name.
    .filter(g=>g.normalizedName.includes(normalized))
    .slice(0,8)
    .map(({normalizedName,...guest})=>guest);

  return {matches};
});

