import { initializeApp } from "firebase/app";
import { getAuth, GoogleAuthProvider } from "firebase/auth";
import { getFirestore } from "firebase/firestore/lite";

const firebaseConfig = {
  apiKey: "AIzaSyBDSR53cyo1Xw4gYPA1lQHO42CE8hyrE5k",
  authDomain: "indonesian-textbook.firebaseapp.com",
  projectId: "indonesian-textbook",
  storageBucket: "indonesian-textbook.firebasestorage.app",
  messagingSenderId: "640236986760",
  appId: "1:640236986760:web:12469a2d9cd6711c099a3d",
};

export const firebaseApp = initializeApp(firebaseConfig);
export const auth = getAuth(firebaseApp);
export const db = getFirestore(firebaseApp);

export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: "select_account" });
