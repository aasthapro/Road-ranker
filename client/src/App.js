import React from 'react';
import { BrowserRouter as Router, Routes, Route } from 'react-router-dom';
import './App.css';
import Navbar from './components/Navbar';
import ReportForm from './components/Reportform';
import AdminDashboard from './components/AdminDashboard';

function App() {
  return (
    <Router>
      <div className="App">
        <h1>Road Ranker Portal</h1>
        {/* The Navbar will stay visible on all pages */}
        <Navbar />

        {/* Define the routes/tabs here */}
        <Routes>
          <Route path="/" element={<ReportForm />} />
          <Route path="/admin" element={<AdminDashboard />} />
        </Routes>
      </div>
    </Router>
  );
}

export default App;