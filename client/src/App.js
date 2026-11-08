import React, { useEffect, useState } from 'react';
import { BrowserRouter as Router, Routes, Route } from 'react-router-dom';
import axios from 'axios';
import './App.css';
import Navbar from './components/Navbar';
import ReportForm from './components/Reportform';
import AdminDashboard from './components/AdminDashboard';
import MyReports from './components/MyReports';
import AuthForm from './components/AuthForm';

function App() {
  const [citizen, setCitizen] = useState(null);
  const [authReady, setAuthReady] = useState(false);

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
    setCitizen(null);
  };

  return (
    <Router>
      <div className="App">
        <h1>Road Ranker Portal</h1>
        <Navbar citizen={citizen} onLogout={handleLogout} />

        <Routes>
          <Route path="/" element={<ReportForm citizen={citizen} authReady={authReady} />} />
          <Route path="/my-reports" element={<MyReports citizen={citizen} authReady={authReady} />} />
          <Route path="/login" element={<AuthForm mode="login" onLoggedIn={setCitizen} />} />
          <Route path="/register" element={<AuthForm mode="register" />} />
          <Route path="/admin" element={<AdminDashboard citizen={citizen} authReady={authReady} />} />
        </Routes>
      </div>
    </Router>
  );
}

export default App;
