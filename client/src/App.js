import React, { useEffect, useRef, useState } from 'react';
import { BrowserRouter as Router, Routes, Route, useNavigate, useLocation } from 'react-router-dom';
import axios from 'axios';
import './App.css';
import Navbar from './components/Navbar';
import ReportForm from './components/Reportform';
import AdminDashboard from './components/AdminDashboard';
import MyReports from './components/MyReports';
import AuthForm from './components/AuthForm';
import { configureSessionExpiry, installSessionExpiryInterceptor, sessionExpiredMessage, adminRevokedMessage } from './sessionExpiry';

function AuthenticatedApp() {
  const [citizen, setCitizen] = useState(null);
  const [authReady, setAuthReady] = useState(false);
  const navigate = useNavigate();
  const location = useLocation();
  const citizenRef = useRef(null);
  citizenRef.current = citizen;

  useEffect(() => {
    installSessionExpiryInterceptor(axios);
    configureSessionExpiry({
      isSignedIn: () => Boolean(citizenRef.current),
      onExpiredSession: () => {
        if (!citizenRef.current) {
          return;
        }
        citizenRef.current = null;
        setCitizen(null);
        navigate('/login', { replace: true, state: { notice: sessionExpiredMessage } });
      },
      onAdminAccessRevoked: () => {
        if (!citizenRef.current) {
          return;
        }
        axios.get('http://localhost:5000/api/auth/me')
          .then((response) => {
            citizenRef.current = response.data;
            setCitizen(response.data);
            if (window.location.pathname === '/admin') {
              navigate('/', { replace: true, state: { notice: adminRevokedMessage } });
            }
          })
          .catch(() => {});
      },
    });
  }, [navigate]);

  useEffect(() => {
    axios.get('http://localhost:5000/api/auth/me')
      .then((response) => setCitizen(response.data))
      .catch(() => setCitizen(null))
      .finally(() => setAuthReady(true));
  }, []);

  const handleLogout = async () => {
    try {
      await axios.post('http://localhost:5000/api/auth/logout');
    } catch (err) {
      console.error('Logout failed:', err);
    }
    citizenRef.current = null;
    setCitizen(null);
  };

  return (
    <div className="app-shell">
      <Navbar citizen={citizen} onLogout={handleLogout} />
      <main className="app-main">
        {location.pathname !== '/login' && location.state && location.state.notice && (
          <p className="banner banner--notice" role="status">{location.state.notice}</p>
        )}

        <Routes>
          <Route path="/" element={<ReportForm citizen={citizen} authReady={authReady} />} />
          <Route path="/my-reports" element={<MyReports citizen={citizen} authReady={authReady} />} />
          <Route path="/login" element={<AuthForm mode="login" onLoggedIn={setCitizen} />} />
          <Route path="/register" element={<AuthForm mode="register" onLoggedIn={setCitizen} />} />
          <Route path="/admin" element={<AdminDashboard citizen={citizen} authReady={authReady} />} />
        </Routes>
      </main>
    </div>
  );
}

function App() {
  return (
    <Router>
      <AuthenticatedApp />
    </Router>
  );
}

export default App;
