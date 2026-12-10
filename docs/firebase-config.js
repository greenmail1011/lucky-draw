// Firebase 網頁設定。這些值本來就會出現在網頁裡，不是機密；真正的保護靠 firestore.rules。
export const firebaseConfig = {
  apiKey: 'AIzaSyDlqRPgOTx_VjsFbZJseoOh5PPidfi9kNA',
  authDomain: 'lucky-draw-2026-3ef84.firebaseapp.com',
  projectId: 'lucky-draw-2026-3ef84',
  storageBucket: 'lucky-draw-2026-3ef84.firebasestorage.app',
  messagingSenderId: '66004801341',
  appId: '1:66004801341:web:9438b79be6c05b1bac5754',
};

// 只有這個 Google 帳號能進主持人頁。必須和 firestore.rules 裡的 isAdmin() 一致。
export const ADMIN_EMAIL = 'greenmail101101@gmail.com';
