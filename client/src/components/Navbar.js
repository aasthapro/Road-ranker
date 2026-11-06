import React from 'react';
import { Link } from 'react-router-dom';

const Navbar = () => {
  return (
    <nav style={{ padding: '15px', background: '#f0f0f0', marginBottom: '20px', textAlign: 'center' }}>
      <Link to="/" style={{ marginRight: '20px', textDecoration: 'none', fontWeight: 'bold' }}>
        Citizen Portal (Submit Report)
      </Link>
      <Link to="/admin" style={{ textDecoration: 'none', fontWeight: 'bold' }}>
        Admin Dashboard
      </Link>
    </nav>
  );
};

export default Navbar;