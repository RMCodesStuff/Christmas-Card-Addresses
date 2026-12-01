// Firebase settings for this site.
//
// These values are not secrets. Every Firebase web app ships them in its page, and
// they only say which project to talk to. Who can read or change the addresses is
// decided by the rules in firestore.rules, which allow only the Google accounts you list.
//
// Paste the object from Firebase console -> Project settings -> Your apps -> Web app
// (see README.md, step 2). Until then the site shows a "not connected yet" card.
export const firebaseConfig = null;
// export const firebaseConfig = {
//   apiKey: 'AIza...',
//   authDomain: 'your-project.firebaseapp.com',
//   projectId: 'your-project',
//   storageBucket: 'your-project.firebasestorage.app',
//   messagingSenderId: '1234567890',
//   appId: '1:1234567890:web:abc123',
// };

// Model for the optional photo scan. Scanning uses a Claude API key that each person
// enters in the app (More -> Settings); the key stays in that browser only.
export const claudeModel = 'claude-sonnet-5-5';
