import {
    onAuthStateChanged,
    sendEmailVerification,
    sendPasswordResetEmail,
    signInWithEmailAndPassword,
    signOut
} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';
import { ADMIN_EMAIL, auth } from './firebase-config.js';

const form = document.getElementById('authForm');
const status = document.getElementById('authStatus');
const submit = document.getElementById('authSubmit');
const password = document.getElementById('authPassword');
const email = document.getElementById('authEmail');
const resetButton = document.getElementById('resetPassword');
const resendButton = document.getElementById('resendVerification');

function emailActionSettings(returnPath) {
    if (['localhost', '127.0.0.1'].includes(window.location.hostname)) return undefined;
    return { url: new URL(returnPath, window.location.href).href };
}

function showStatus(message, isError = false) {
    status.textContent = message;
    status.classList.toggle('error', isError);
}

form.addEventListener('submit', async event => {
    event.preventDefault();
    submit.disabled = true;
    showStatus('');
    try {
        const address = email.value.trim();
        const credential = await signInWithEmailAndPassword(auth, address, password.value);
    if (credential.user.email?.toLowerCase() !== ADMIN_EMAIL) {
        await signOut(auth);
        showStatus('This sign-in page is for the AviTech administrator. Use the public website to sign in to a member account.', true);
        return;
    }
        if (!credential.user.emailVerified) {
            showStatus('Please verify the administrator email using the link we sent before continuing.', true);
            resendButton.hidden = false;
            return;
        }
        window.location.assign('admin.html');
    } catch (error) {
        console.error('Account operation failed:', error);
        showStatus(error.message || 'The account request could not be completed.', true);
    } finally {
        submit.disabled = false;
    }
});

resendButton.addEventListener('click', async () => {
    if (!auth.currentUser) {
        showStatus('Sign in to the unverified account first.', true);
        return;
    }
    try {
        await sendEmailVerification(auth.currentUser, emailActionSettings('auth.html'));
        showStatus('A new verification email has been sent.');
    } catch (error) {
        console.error('Could not resend verification email:', error);
        showStatus(error.message || 'The verification email could not be sent.', true);
    }
});

resetButton.addEventListener('click', async () => {
    const address = email.value.trim();
    if (!address) {
        showStatus('Enter your email address first, then choose Forgot password.', true);
        email.focus();
        return;
    }
    try {
        await sendPasswordResetEmail(auth, address, emailActionSettings('auth.html'));
        showStatus('If an account exists for that address, a password reset email has been sent.');
    } catch (error) {
        console.error('Password reset request failed:', error);
        showStatus(error.message || 'The password reset email could not be sent.', true);
    }
});

onAuthStateChanged(auth, user => {
    resendButton.hidden = !user || user.emailVerified;
});
