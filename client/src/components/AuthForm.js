import React, { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import axios from 'axios';

const formStyle = {
  display: 'flex',
  flexDirection: 'column',
  gap: '10px',
  maxWidth: '400px',
  margin: '20px auto',
  padding: '20px',
  border: '1px solid #ccc',
  borderRadius: '8px',
  backgroundColor: '#f9f9f9',
  textAlign: 'left',
};

const AuthForm = ({ mode, onLoggedIn }) => {
  const navigate = useNavigate();
  const location = useLocation();
  const isRegister = mode === 'register';
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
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
    <form onSubmit={handleSubmit} style={formStyle}>
      <h2>{isRegister ? 'Create a citizen account' : 'Citizen login'}</h2>
      {!isRegister && location.state && location.state.notice && (
        <p style={{ color: '#6b4e00' }}>{location.state.notice}</p>
      )}
      {isRegister && (
        <label>
          <strong>Name</strong>
          <input value={fullName} onChange={(event) => setFullName(event.target.value)} style={{ width: '100%', padding: '8px', marginTop: '5px' }} />
        </label>
      )}
      <label>
        <strong>Email</strong>
        <input type="email" value={email} onChange={(event) => setEmail(event.target.value)} style={{ width: '100%', padding: '8px', marginTop: '5px' }} />
      </label>
      <label>
        <strong>Password</strong>
        <input type="password" value={password} onChange={(event) => setPassword(event.target.value)} style={{ width: '100%', padding: '8px', marginTop: '5px' }} />
      </label>
      <button type="submit" style={{ padding: '10px', backgroundColor: '#007bff', color: 'white', border: 'none', borderRadius: '4px', cursor: 'pointer' }}>
        {isRegister ? 'Register' : 'Log in'}
      </button>
      {message && <p style={{ color: '#0b6b2f' }}>{message} <Link to="/login">Log in</Link></p>}
      {error && <p style={{ color: '#990000' }}>{error}</p>}
      <p>
        {isRegister ? <Link to="/login">Already have an account? Log in</Link> : <Link to="/register">Need an account? Register</Link>}
      </p>
    </form>
  );
};

export default AuthForm;
