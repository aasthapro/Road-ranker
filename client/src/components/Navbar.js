import React from 'react';
import { Link } from 'react-router-dom';

const Navbar = ({ citizen, onLogout }) => {
  return (
    <nav style={{ padding: '15px', background: '#f0f0f0', marginBottom: '20px', textAlign: 'center' }}>
      <Link to="/" style={{ marginRight: '20px', textDecoration: 'none', fontWeight: 'bold' }}>
        Citizen Portal (Submit Report)
      </Link>
      {citizen && (
        <Link to="/my-reports" style={{ marginRight: '20px', textDecoration: 'none', fontWeight: 'bold' }}>
          My Reports
        </Link>
      )}
      {citizen && citizen.role === 'admin' && (
        <Link to="/admin" style={{ marginRight: '20px', textDecoration: 'none', fontWeight: 'bold' }}>
          Admin Dashboard
        </Link>
      )}
      {citizen ? (
        <span>
          <strong>{citizen.full_name}</strong>
          <button type="button" onClick={onLogout} style={{ marginLeft: '12px', padding: '6px 10px', cursor: 'pointer' }}>
            Log out
          </button>
        </span>
      ) : (
        <span>
          <Link to="/register" style={{ marginRight: '12px', textDecoration: 'none', fontWeight: 'bold' }}>
            Register
          </Link>
          <Link to="/login" style={{ textDecoration: 'none', fontWeight: 'bold' }}>
            Login
          </Link>
        </span>
      )}
    </nav>
  );
};

export default Navbar;
