import React, { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import axios from 'axios';
import './AuthForm.css';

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
      <button className="auth-submit" type="submit">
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
