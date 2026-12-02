import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js';
import { getAuth } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';
import { getFirestore } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';

const firebaseConfig = {
    apiKey: 'AIzaSyBfSL-0mmVd1jw2bU-IDQP2xoYC2CoprFw',
    authDomain: 'avitech-ba800.firebaseapp.com',
    projectId: 'avitech-ba800',
    storageBucket: 'avitech-ba800.firebasestorage.app',
    messagingSenderId: '26020211297',
    appId: '1:26020211297:web:7926d31d989a0e26e15820',
    measurementId: 'G-856VZBK3BG'
};

export const ADMIN_EMAIL = 'avitechcorp6355@gmail.com';
export const firebaseApp = initializeApp(firebaseConfig);
export const auth = getAuth(firebaseApp);
export const db = getFirestore(firebaseApp);
