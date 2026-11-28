import React, { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import axios from 'axios';
import './AuthForm.css';

const gisScriptUrl = 'https://accounts.google.com/gsi/client';
let gisScript;

function loadGisScript() {
  if (window.google && window.google.accounts && window.google.accounts.id) {
    return Promise.resolve();
  }
  if (gisScript) {
    return gisScript;
  }
  gisScript = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = gisScriptUrl;
    script.async = true;
    script.defer = true;
    script.onload = () => resolve();
    script.onerror = () => {
      gisScript = null;
      reject(new Error('Google sign-in could not be loaded.'));
    };
    document.head.appendChild(script);
  });
  return gisScript;
}

const AuthForm = ({ mode, onLoggedIn }) => {
  const navigate = useNavigate();
  const location = useLocation();
  const isRegister = mode === 'register';
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [passwordVisible, setPasswordVisible] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [clientId, setClientId] = useState('');
  const [googleReady, setGoogleReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const buttonRef = useRef(null);
  const onLoggedInRef = useRef(onLoggedIn);
  const navigateRef = useRef(navigate);
  const busyRef = useRef(false);
  const handleGoogleRef = useRef(async () => {});
  onLoggedInRef.current = onLoggedIn;
  navigateRef.current = navigate;

  handleGoogleRef.current = async (response) => {
    if (busyRef.current) {
      return;
    }
    setMessage('');
    setError('');
    if (!response || typeof response.credential !== 'string' || !response.credential) {
      setError('Google sign-in was cancelled.');
      return;
    }

    busyRef.current = true;
    setBusy(true);
    try {
      const result = await axios.post('http://localhost:5000/api/auth/google', {
        credential: response.credential,
      });
      if (onLoggedInRef.current) {
        onLoggedInRef.current(result.data);
      }
      navigateRef.current('/');
    } catch (err) {
      const serverMessage = err.response && err.response.data && err.response.data.error;
      setError(serverMessage || 'The request failed. Is the server running?');
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  useEffect(() => {
    let cancelled = false;
    axios.get('http://localhost:5000/api/auth/google/client-id')
      .then((response) => {
        const id = response.data && response.data.clientId;
        if (!cancelled && typeof id === 'string' && id) {
          setClientId(id);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!clientId || !buttonRef.current) {
      return undefined;
    }
    let cancelled = false;
    const holder = buttonRef.current;

    loadGisScript()
      .then(() => {
        if (cancelled || !window.google || !window.google.accounts) {
          return;
        }
        window.google.accounts.id.initialize({
          client_id: clientId,
          callback: (response) => handleGoogleRef.current(response),
          auto_select: false,
          cancel_on_tap_outside: true,
          ux_mode: 'popup',
          itp_support: true,
        });
        const width = holder.clientWidth > 240 ? holder.clientWidth : 320;
        holder.replaceChildren();
        window.google.accounts.id.renderButton(holder, {
          type: 'standard',
          theme: 'outline',
          size: 'large',
          text: 'continue_with',
          shape: 'rectangular',
          logo_alignment: 'left',
          width,
          locale: 'en',
          context: isRegister ? 'signup' : 'signin',
        });
        if (!cancelled) {
          setGoogleReady(true);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setGoogleReady(false);
          setError('Google sign-in could not be loaded.');
        }
      });

    return () => {
      cancelled = true;
      holder.replaceChildren();
    };
  }, [clientId, isRegister]);

  const handleSubmit = async (event) => {
    event.preventDefault();
    setMessage('');
    setError('');

    try {
      if (isRegister) {
        const response = await axios.post('http://localhost:5000/api/auth/register', {
          full_name: fullName,
          email,
          password,
        });
        setMessage(response.data.message);
        setPassword('');
        return;
      }

      const response = await axios.post('http://localhost:5000/api/auth/login', { email, password });
      onLoggedIn(response.data);
      navigate('/');
    } catch (err) {
      const serverMessage = err.response && err.response.data && err.response.data.error;
      setError(serverMessage || 'The request failed. Is the server running?');
    }
  };

  return (
    <form className="auth-card" onSubmit={handleSubmit}>
      <h2 className="auth-card__title">{isRegister ? 'Create a citizen account' : 'Citizen login'}</h2>
      <p className="auth-card__lead">
        {isRegister
          ? 'Use your name, email, and a password to file road reports.'
          : 'Sign in to report a road problem and follow its status.'}
      </p>
      {!isRegister && location.state && location.state.notice && (
        <p className="banner banner--notice" role="status">{location.state.notice}</p>
      )}
      {clientId && (
        <div className="auth-google">
          <div ref={buttonRef} className="auth-google__button" />
        </div>
      )}
      {googleReady && <p className="auth-divider">or</p>}
      {isRegister && (
        <label className="auth-field">
          <span className="auth-field__label">Name</span>
          <input className="auth-field__control" value={fullName} onChange={(event) => setFullName(event.target.value)} />
        </label>
      )}
      <label className="auth-field">
        <span className="auth-field__label">Email</span>
        <input className="auth-field__control" type="email" value={email} onChange={(event) => setEmail(event.target.value)} />
      </label>
      <label className="auth-field">
        <span className="auth-field__label">Password</span>
        <span className="auth-password">
          <input
            className="auth-field__control auth-password__control"
            type={passwordVisible ? 'text' : 'password'}
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
          <button
            className="auth-password__toggle"
            type="button"
            aria-pressed={passwordVisible}
            onClick={() => setPasswordVisible((visible) => !visible)}
          >
            {passwordVisible ? 'Hide' : 'Show'}
          </button>
        </span>
      </label>
      <button className="auth-submit" type="submit" disabled={busy}>
        {isRegister ? 'Register' : 'Log in'}
      </button>
      {message && <p className="banner banner--success">{message} <Link to="/login">Log in</Link></p>}
      {error && <p className="banner banner--error">{error}</p>}
      <p className="auth-switch">
        {isRegister ? <Link to="/login">Already have an account? Log in</Link> : <Link to="/register">Need an account? Register</Link>}
      </p>
    </form>
  );
};

export default AuthForm;
